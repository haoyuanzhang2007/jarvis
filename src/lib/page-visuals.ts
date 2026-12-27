/** Uploaded pictures use a relative route, so a saved notebook keeps working
 * when the bundled server reopens on a different loopback port. */
export function isUploadedPicture(raw: string) {
  return /^\/api\/files\/[\w-]+\/[\w-]+\.(?:png|jpe?g|gif|webp|svg|avif|bmp|ico|tiff?|heic)$/i.test(raw);
}

export const COVER_ART = [
  { name: "Sunrise", url: "/covers/sunrise.svg" },
  { name: "Coast", url: "/covers/coast.svg" },
  { name: "Ridges", url: "/covers/ridges.svg" },
  { name: "Garden", url: "/covers/garden.svg" },
] as const;

export const SYMBOL_TONES = {
  default: "var(--workspace-ink, currentColor)", gray: "#989692", brown: "#a27664",
  orange: "#de8741", yellow: "#d29d28", green: "#479672", blue: "#3784c4",
  purple: "#9561be", pink: "#cd588f", red: "#cf5855",
} as const;
export type SymbolTone = keyof typeof SYMBOL_TONES;

// A fixed catalog prevents arbitrary paths, module names or CSS colors
// entering the renderer from old documents or imports.
export const SYMBOLS = [
  "FileText", "Notebook", "CalendarDays", "CalendarCheck", "BookOpen", "Book", "BookMarked", "Bookmark",
  "Library", "GraduationCap", "School", "Backpack", "PencilRuler", "PenTool", "Pencil", "Highlighter",
  "StickyNote", "Paperclip", "ListTodo", "ListChecks", "ClipboardList", "ClipboardCheck", "CheckSquare", "SquarePen",
  "Folder", "FolderOpen", "Files", "Archive", "Inbox", "LayoutDashboard", "LayoutGrid", "Columns3",
  "Table2", "Database", "ChartColumn", "ChartPie", "TrendingUp", "Presentation", "Target", "Flag",
  "Tag", "Tags", "Briefcase", "Calculator", "Wallet", "CreditCard", "ShoppingBag", "Users",
  "UserRound", "Handshake", "Contact", "MessageCircle", "Mail", "Send", "Megaphone", "Bell",
  "Phone", "Globe", "Map", "MapPin", "Compass", "Navigation", "Plane", "Car",
  "Train", "Bike", "Ship", "House", "Building", "Landmark", "Store", "Trees",
  "Mountain", "Tent", "TreePine", "Flower2", "Leaf", "Sprout", "Apple", "Coffee",
  "Cake", "Pizza", "Cherry", "Sun", "Moon", "Cloud", "CloudSun", "CloudRain",
  "Snowflake", "Rainbow", "Umbrella", "Waves", "Flame", "Zap", "Droplets", "Star",
  "Heart", "Smile", "Laugh", "Gift", "Trophy", "Medal", "Crown", "ThumbsUp",
  "Sparkles", "Gem", "Lightbulb", "Rocket", "Puzzle", "Brain", "Atom", "FlaskConical",
  "Microscope", "Dna", "Magnet", "Telescope", "Code", "CodeXml", "Terminal", "Laptop",
  "Monitor", "Smartphone", "Camera", "Image", "Video", "Film", "Music", "Headphones",
  "Mic", "Palette", "Brush", "Gamepad2", "Dice5", "Dumbbell", "Activity", "Stethoscope",
  "Pill", "Hospital", "PawPrint", "Cat", "Dog", "Bird", "Fish", "Rabbit",
  "Ghost", "Bot", "HeartPulse", "Server", "Cpu", "HardDrive", "Key", "Lock",
  "Shield", "Settings", "Wrench", "Hammer", "Scissors", "Ruler", "Timer", "Clock",
  "Hourglass", "Watch", "Repeat", "RefreshCw", "Infinity", "Plus", "Minus", "Check",
  "X", "CircleCheck", "CircleX", "CircleHelp", "Info", "TriangleAlert", "Search", "Link",
  "ExternalLink", "ArrowRight", "ArrowUpRight", "ArrowDown", "CircleArrowRight", "Square", "Circle", "Triangle",
  "Hexagon", "Shapes", "Box", "Package", "Layers",
] as const;
export type SymbolName = typeof SYMBOLS[number];
const symbolNames = new Set<string>(SYMBOLS);

export function decodeSymbol(value: string) {
  const parts = value.split(":");
  if (parts.length !== 3 || parts[0] !== "symbol" || !symbolNames.has(parts[1]) ||
    !Object.hasOwn(SYMBOL_TONES, parts[2])) return null;
  return { name: parts[1] as SymbolName, tone: parts[2] as SymbolTone };
}

export function encodeSymbol(name: SymbolName, tone: SymbolTone) {
  return "symbol:" + name + ":" + tone;
}

export function symbolLabel(name: string) {
  return name.replace(/([a-z])([A-Z0-9])/g, "$1 $2").toLowerCase();
}
