import type { Prisma, Ticket } from "@prisma/client";
import { descriptionDoc } from "@/lib/description";
import { TICKET_PRIORITIES, TICKET_STATUSES, TICKET_TYPES, isClosed, keyPrefix, ticketKey } from "@/lib/tickets";
import { type Args, check, json, required, str } from "./common";
import type { Journal, Writer } from "./journal";

function date(raw: unknown) {
  if (raw === undefined) return undefined;
  if (raw === "") return null;
  const result = new Date(str(raw));
  check(Number.isFinite(result.getTime()), "Supply a valid ISO date.");
  return result;
}

async function referencedTicket(j: Journal, value: unknown) {
  const ref = required(value, "ticket id");
  const ticket = await j.tx.ticket.findFirst({
    where: { workspaceId: j.run.workspaceId, OR: [{ id: ref }, { key: ref.toUpperCase() }] },
  });
  check(ticket, "Ticket not found.");
  return ticket;
}

async function labels(j: Journal, id: string, values: unknown, mode: "add" | "remove" | "toggle") {
  if (!values) return;
  check(Array.isArray(values) && values.length <= 30);
  for (const labelId of new Set(values)) {
    check(typeof labelId === "string" && await j.tx.label.count({ where: { id: labelId, workspaceId: j.run.workspaceId } }), "Label not found.");
    const data = { ticketId: id, labelId };
    const old = await j.tx.ticketLabel.findUnique({ where: { ticketId_labelId: data } });
    if (old && mode !== "add") {
      await j.tx.ticketLabel.delete({ where: { id: old.id } });
      j.record("ticketLabel", old, null);
    } else if (!old && mode !== "remove") j.record("ticketLabel", null, await j.tx.ticketLabel.create({ data }));
  }
}

async function ticketFields(j: Journal, args: Args, ticket?: Ticket) {
  const { workspaceId } = j.run;
  const projectId = args.projectId === undefined ? ticket?.projectId : str(args.projectId) || null;
  const assigneeId = args.assigneeId === undefined ? ticket?.assigneeId : str(args.assigneeId) || null;
  let milestoneId = args.milestoneId === undefined ? ticket?.milestoneId : str(args.milestoneId) || null;
  if (args.projectId !== undefined && !args.milestoneId && projectId !== ticket?.projectId) milestoneId = null;
  if (projectId) check(await j.tx.project.count({ where: { id: projectId, workspaceId } }), "Project not found.");
  if (assigneeId) check(await j.tx.workspaceMember.count({ where: { workspaceId, userId: assigneeId } }), "Member not found.");
  if (milestoneId) check(projectId && await j.tx.milestone.count({ where: { id: milestoneId, projectId } }), "Milestone not found.");
  const status = str(args.status, ticket?.status ?? "todo");
  const priority = str(args.priority, ticket?.priority ?? "none");
  const type = str(args.type, ticket?.type ?? "task");
  check(TICKET_STATUSES.some(t => t.id === status) && TICKET_PRIORITIES.some(p => p.id === priority) &&
    TICKET_TYPES.some(t => t.id === type), "Unknown ticket status, priority or type.");
  if (args.estimateUnit) check(["points", "hours", "days"].includes(str(args.estimateUnit)));
  return {
    projectId, milestoneId, assigneeId, status, priority, type, dueDate: date(args.dueDate),
    completedAt: isClosed(status) ? ticket?.completedAt ?? new Date() : null,
    ...(typeof args.archived === "boolean" ? { archived: args.archived } : {}),
    ...(typeof args.estimate === "number" ? { estimate: args.estimate } : {}),
    ...(args.estimateUnit ? { estimateUnit: str(args.estimateUnit) } : {}),
    ...(typeof args.description === "string" ? { description: json(descriptionDoc(args.description.slice(0, 10000))) } : {}),
  };
}

export const manageTicket: Writer = async (j, args) => {
  const { tx, run, record } = j;
  const { workspaceId, userId } = run;
  const op = args.action;
  if (op === "create_label" || op === "update_label") {
    const old = await tx.label.findFirst({ where: { id: str(args.labelId), workspaceId } });
    check(op === "create_label" || old, "Label not found.");
    const data = { name: required(args.name ?? old?.name, "name", 80), color: str(args.color, old?.color ?? "gray").slice(0, 24) };
    const label = op === "update_label" && old
      ? await tx.label.update({ where: { id: old.id }, data }) : await tx.label.create({ data: { ...data, workspaceId } });
    record("label", op === "create_label" ? null : old, label);
    return { label: label.name, result: { labelId: label.id } };
  }
  if (op === "link") {
    const from = await referencedTicket(j, args.fromId);
    const to = await referencedTicket(j, args.toId);
    check(from.id !== to.id, "Tickets cannot link to themselves.");
    const relation = await tx.ticketRelation.create({ data: { fromId: from.id, toId: to.id, type: str(args.relationType, "relates") } });
    record("ticketRelation", null, relation);
    return { label: from.key + " · " + to.key, result: { relationId: relation.id } };
  }
  if (op === "unlink") {
    const old = await tx.ticketRelation.findFirst({ where: { id: str(args.relationId), from: { workspaceId }, to: { workspaceId } } });
    check(old, "Relation not found.");
    await tx.ticketRelation.delete({ where: { id: old.id } });
    record("ticketRelation", old, null);
    return { label: "Ticket link", result: { unlinked: true } };
  }
  if (op === "create") {
    const title = required(args.title, "title", 500);
    const parent = args.parentId ? await referencedTicket(j, args.parentId) : null;
    const fields = await ticketFields(j, args);
    const workspace = await tx.workspace.update({
      where: { id: workspaceId }, data: { ticketCounter: { increment: 1 } }, select: { name: true, ticketCounter: true },
    });
    const number = workspace.ticketCounter;
    const last = await tx.ticket.aggregate({ where: { workspaceId, status: fields.status }, _max: { position: true } });
    const ticket = await tx.ticket.create({ data: {
      ...fields, title, workspaceId, number, key: ticketKey(keyPrefix(workspace.name), number),
      reporterId: userId, parentId: parent?.id, position: (last._max.position ?? 0) + 1000,
    } });
    record("ticket", null, ticket);
    await labels(j, ticket.id, args.labelIds, "add");
    return { label: ticket.key + " · " + ticket.title, result: { id: ticket.id, key: ticket.key, title: ticket.title } };
  }
  const ids = op === "bulk_update" ? args.ticketIds : [args.ticketId];
  check(Array.isArray(ids) && ids.length && ids.length <= 80);
  const keys: string[] = [];
  for (const id of new Set(ids)) {
    const ticket = await referencedTicket(j, id);
    keys.push(ticket.key);
    if (op === "toggle_label") await labels(j, ticket.id, [args.labelId], "toggle");
    else if (op === "comment") {
      const entry = await tx.ticketComment.create({ data: {
        ticketId: ticket.id, authorId: userId, body: required(args.body, "comment", 4000),
      } });
      record("ticketComment", null, entry);
    } else {
      const data: Prisma.TicketUncheckedUpdateInput = op === "archive" || op === "restore" ? { archived: op === "archive" } : {
        ...await ticketFields(j, args, ticket),
        ...(args.title !== undefined ? { title: required(args.title, "title", 500) } : {}),
      };
      record("ticket", ticket, await tx.ticket.update({ where: { id: ticket.id }, data }));
      await labels(j, ticket.id, args.addLabelIds ?? args.labelIds, "add");
      await labels(j, ticket.id, args.removeLabelIds, "remove");
    }
  }
  return { label: keys.join(", ").slice(0, 300), result: { updated: keys } };
};

export const manageProject: Writer = async ({ tx, run, record }, args) => {
  const workspaceId = run.workspaceId;
  const op = args.action;
  const old = await tx.project.findFirst({ where: { id: str(args.projectId), workspaceId } });
  check(old || op === "create", "Project not found.");
  const description = args.description === undefined ? undefined : str(args.description).slice(0, 20000);
  const dueDate = date(args.dueDate);
  if (op === "add_milestone" || op === "update_milestone") {
    const projectId = required(old?.id, "project id");
    const milestone = await tx.milestone.findFirst({ where: { id: str(args.milestoneId), projectId } });
    check(milestone || op === "add_milestone", "Milestone not found.");
    const data = { name: required(args.name ?? milestone?.name, "milestone name", 200), description, dueDate, completedAt: date(args.completedAt) };
    const result = op === "update_milestone" && milestone
      ? await tx.milestone.update({ where: { id: milestone.id }, data })
      : await tx.milestone.create({ data: { ...data, projectId } });
    record("milestone", op === "add_milestone" ? null : milestone, result);
    return { label: result.name, result: { milestoneId: result.id } };
  }
  const data = {
    name: required(args.name ?? old?.name, "project name", 200), description, dueDate, startDate: date(args.startDate),
    ...(args.status ? { status: required(args.status, "status", 32) } : {}),
    ...(args.color ? { color: required(args.color, "color", 24) } : {}),
    ...(args.icon ? { icon: required(args.icon, "icon", 64) } : {}),
    ...(typeof args.summary === "string" ? { summary: args.summary.slice(0, 1000) } : {}),
  };
  const result = op === "update" && old
    ? await tx.project.update({ where: { id: old.id }, data })
    : await tx.project.create({ data: { ...data, workspaceId, ownerId: run.userId } });
  record("project", op === "create" ? null : old, result);
  return { label: result.name, result: { projectId: result.id } };
};

export const manageCycle: Writer = async (j, args) => {
  const { tx, run, record } = j;
  const workspaceId = run.workspaceId;
  const old = await tx.cycle.findFirst({ where: { id: str(args.cycleId), workspaceId } });
  check(old || args.action === "create" || (args.action === "assign" && args.cycleId === ""), "Cycle not found.");
  if (args.action === "assign") {
    const ticket = await referencedTicket(j, args.ticketId);
    const updated = await tx.ticket.update({ where: { id: ticket.id }, data: { cycleId: old?.id ?? null } });
    record("ticket", ticket, updated);
    return { label: ticket.key, result: { ticketId: ticket.id, cycleId: updated.cycleId } };
  }
  const startDate = date(args.startDate) ?? old?.startDate;
  const endDate = date(args.endDate) ?? old?.endDate;
  check(startDate && endDate && startDate < endDate, "Provide a start date before the end date.");
  const data = { name: required(args.name ?? old?.name, "cycle name", 200), startDate, endDate,
    ...(typeof args.goal === "string" ? { goal: args.goal.slice(0, 5000) } : {}) };
  const result = args.action === "update" && old ? await tx.cycle.update({ where: { id: old.id }, data })
    : await tx.cycle.create({ data: { ...data, workspaceId } });
  record("cycle", args.action === "create" ? null : old, result);
  return { label: result.name, result: { cycleId: result.id } };
};
