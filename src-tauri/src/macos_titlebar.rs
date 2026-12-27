//! Native title-bar hit testing for the overlay webview. AppKit owns the
//! mouse gesture, including double-click and moving between Spaces. The
//! document reports only the rectangles occupied by controls in its top row.
use std::cell::RefCell;

use objc2::{
    define_class, msg_send, rc::Retained, DefinedClass, MainThreadMarker, MainThreadOnly, Message,
};
use objc2_app_kit::{
    NSAutoresizingMaskOptions as Mask, NSEvent, NSScreen, NSView, NSWindow, NSWindowStyleMask,
};
use objc2_foundation::{NSPoint, NSRect, NSSize};
use serde::Deserialize;
use tauri::Manager;

const HEIGHT: f64 = 36.;
const RESIZE_EDGE: f64 = 3.;

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum Chrome {
    Layout { layout: Layout },
    Zoom { step: i8 },
    ToggleFullScreen,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Layout {
    width: f64,
    height: f64,
    controls: Vec<[f64; 4]>,
}

impl Layout {
    fn valid(&self) -> bool {
        (160.0..=65536.).contains(&self.width)
            && (0.0..=100.).contains(&self.height)
            && self.controls.len() <= 256
            && self
                .controls
                .iter()
                .all(|r| r.iter().all(|v| v.is_finite()) && r[2] >= r[0] && r[3] >= r[1])
    }

    fn can_drag(&self, point: NSPoint, native_width: f64) -> bool {
        // Never trap a native edge, the traffic lights, or content outside
        // the top row. AppKit uses points, WebKit uses zoomed CSS pixels.
        if point.x < RESIZE_EDGE
            || point.x > native_width - RESIZE_EDGE
            || point.y < RESIZE_EDGE
            || (point.x < 74. && point.y < 30.)
            || point.y > HEIGHT * 3.
        {
            return false;
        }
        let scale = self.width / native_width;
        let (x, y) = (point.x * scale, point.y * scale);
        y < self.height
            && !self
                .controls
                .iter()
                .any(|&[left, top, right, bottom]| x >= left && x < right && y >= top && y < bottom)
    }
}

struct DragAreaState {
    flipped: bool,
    layout: RefCell<Option<Layout>>,
}

define_class!(
    #[unsafe(super(NSView))]
    #[ivars = DragAreaState]
    #[name = "LatentWindowDragArea"]
    struct WindowDragArea;

    impl WindowDragArea {
        // hitTest: receives a point in the superview's coordinates. A nil
        // result lets WebKit handle buttons, scroll, typing and tab reordering.
        #[unsafe(method_id(hitTest:))]
        fn hit_test(&self, point:NSPoint) -> Option<Retained<NSView>> {
            self.hit_at(point)
        }

        #[unsafe(method(mouseDown:))]
        fn mouse_down(&self, event: &NSEvent) {
            if let Some(window) = self.window() {
                if event.clickCount() == 2 {
                    window.performZoom(None);
                } else {
                    window.performWindowDragWithEvent(event);
                }
            }
        }
    }
);

impl WindowDragArea {
    fn hit_at(&self, point: NSPoint) -> Option<Retained<NSView>> {
        let frame = self.frame();
        let x = point.x - frame.origin.x;
        let y = if self.ivars().flipped {
            point.y - frame.origin.y
        } else {
            frame.origin.y + frame.size.height - point.y
        };
        if x < 0. || y < 0. || y >= frame.size.height || x >= frame.size.width {
            return None;
        }
        let layout = self.ivars().layout.try_borrow().ok()?;
        let drag = layout
            .as_ref()?
            .can_drag(NSPoint::new(x, y), frame.size.width);
        drag.then(|| self.retain().into_super())
    }
}

// Window state restores a previous display's coordinates if even a single
// corner is on screen. Keep both the traffic lights and the trailing drag
// area reachable when the app reopens on a smaller display.
fn visible_frame(saved: NSRect, available: NSRect, min: NSSize) -> NSRect {
    let size = NSSize::new(
        saved.size.width.min(available.size.width).max(min.width),
        saved.size.height.min(available.size.height).max(min.height),
    );
    let left = available.origin.x;
    let bottom = available.origin.y;
    let x = saved
        .origin
        .x
        .min(left + available.size.width - size.width)
        .max(left);
    // If a small display cannot fit our minimum height, keep the top edge.
    let y = saved
        .origin
        .y
        .max(bottom)
        .min(bottom + available.size.height - size.height);
    NSRect::new(NSPoint::new(x, y), size)
}

fn keep_controls_visible(window: &NSWindow, mtm: MainThreadMarker) {
    if window.styleMask().contains(NSWindowStyleMask::FullScreen) || window.isMiniaturized() {
        return;
    }
    let Some(screen) = window.screen().or_else(|| NSScreen::mainScreen(mtm)) else {
        return;
    };
    let current = window.frame();
    let adjusted = visible_frame(current, screen.visibleFrame(), window.minSize());
    if current != adjusted {
        window.setFrame_display(adjusted, true);
    }
}

pub fn install(window: &tauri::WebviewWindow) -> Result<(), Box<dyn std::error::Error>> {
    let mtm = MainThreadMarker::new().ok_or("Title bar must be installed on the main thread")?;
    let raw = window.ns_window()?;
    // SAFETY: Tauri returns the main window's NSWindow. We borrow it on the
    // main thread only during setup, while its WebviewWindow is alive.
    let native = unsafe { raw.cast::<NSWindow>().as_ref() }.ok_or("Missing native window")?;
    keep_controls_visible(native, mtm);
    let view = native.contentView().ok_or("Missing window content view")?;
    ensure_drag_area(&view, mtm);
    Ok(())
}

fn ensure_drag_area(view: &NSView, mtm: MainThreadMarker) -> Retained<WindowDragArea> {
    for child in view.subviews().iter() {
        if let Some(area) = child.downcast_ref::<WindowDragArea>() {
            return area.retain();
        }
    }
    let bounds = view.bounds();
    let flipped = view.isFlipped();
    // The invisible hit-test view covers the tallest supported zoom. Every
    // point below the actual measured row passes through.
    let height = HEIGHT * 3.;
    let top = if flipped {
        0.
    } else {
        bounds.size.height - height
    };
    let frame = NSRect::new(
        NSPoint::new(0., top),
        NSSize::new(bounds.size.width, height),
    );
    let allocated = WindowDragArea::alloc(mtm).set_ivars(DragAreaState {
        flipped,
        layout: RefCell::new(None),
    });
    // SAFETY: initWithFrame is NSView's designated initializer.
    let handle: Retained<WindowDragArea> =
        unsafe { msg_send![super(allocated),initWithFrame:frame] };
    let vertical = if flipped {
        Mask::ViewMaxYMargin
    } else {
        Mask::ViewMinYMargin
    };
    handle.setAutoresizingMask(Mask::ViewWidthSizable | vertical);
    view.addSubview(&handle);
    handle
}

pub fn handle(window: &tauri::WebviewWindow, request: Chrome) -> Result<f64, &'static str> {
    let denied = "Desktop title bar unavailable.";
    let app = window.app_handle();
    let url = window.url().map_err(|_| denied)?;
    let running = crate::navigation::active_origin(app);
    if !(window.label() == "main" || window.label().starts_with("latent-page-"))
        || crate::agent_files::workspace_at(&url, running.as_ref(), crate::hot_dev(app)).is_none()
    {
        return Err(denied);
    }
    match request {
        Chrome::Layout { layout } if layout.valid() => {
            let mtm = MainThreadMarker::new().ok_or(denied)?;
            let raw = window.ns_window().map_err(|_| denied)?;
            // SAFETY: the current webview retains its NSWindow throughout
            // this synchronous main-thread call.
            let native = unsafe { raw.cast::<NSWindow>().as_ref() }.ok_or(denied)?;
            let view = native.contentView().ok_or(denied)?;
            let area = ensure_drag_area(&view, mtm);
            // The window-state plugin can finish restoring the old display
            // after app setup. Check once when the workspace is actually ready,
            // never on every resize or drag.
            if area.ivars().layout.borrow().is_none() {
                keep_controls_visible(native, mtm);
            }
            let zoom = view.bounds().size.width / layout.width;
            *area.ivars().layout.borrow_mut() = Some(layout);
            Ok(zoom)
        }
        Chrome::ToggleFullScreen if window.is_focused().unwrap_or(false) => {
            let full = window.is_fullscreen().map_err(|_| denied)?;
            window.set_fullscreen(!full).map_err(|_| denied)?;
            Ok(1.)
        }
        Chrome::Zoom { step }
            if (-1..=1).contains(&step) && window.is_focused().unwrap_or(false) =>
        {
            crate::shell::zoom_window(window, i16::from(step)).ok_or(denied)
        }
        _ => Err(denied),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn rect(x: f64, y: f64, width: f64, height: f64) -> NSRect {
        NSRect::new(NSPoint::new(x, y), NSSize::new(width, height))
    }

    #[test]
    fn preserves_on_screen_size_and_position_on_secondary_monitor() {
        let visible = rect(-1920., -108., 1920., 1012.);
        let frame = rect(-1600., -100., 1360., 900.);
        assert_eq!(
            visible_frame(frame, visible, NSSize::new(800., 580.)),
            frame
        );
    }

    #[test]
    fn restores_drag_area_and_buttons_after_display_change() {
        let visible = rect(0., 0., 1512., 862.);
        let offscreen = rect(280., -38., 1360., 900.);
        assert_eq!(
            visible_frame(offscreen, visible, NSSize::new(800., 580.)),
            rect(152., 0., 1360., 862.)
        );
        let tiny = rect(12., 20., 720., 540.);
        assert_eq!(
            visible_frame(offscreen, tiny, NSSize::new(800., 580.)),
            rect(12., -20., 800., 580.)
        );
    }
}

#[cfg(test)]
mod drag_tests {
    use super::*;

    fn row() -> Layout {
        Layout {
            width: 1200.,
            height: 36.,
            controls: vec![
                [80., 4., 109., 32.],
                [210., 4., 239., 32.],
                [241., 4., 270., 32.],
                [274., 0., 280., 36.],
                [289., 6., 313., 30.],
                [317., 6., 341., 30.],
                [348., 0., 522., 36.],
                [534., 4., 558., 32.],
            ],
        }
    }

    #[test]
    fn entire_row_except_interactive_content_moves_the_window() {
        let layout = row();
        assert!(layout.valid());
        for x in [78., 110., 156., 209., 282., 343., 528., 595., 1196.] {
            assert!(layout.can_drag(NSPoint::new(x, 16.), 1200.), "blank x={x}");
        }
        for x in [
            1., 13., 50., 90., 212., 244., 276., 300., 330., 440., 545., 1199.,
        ] {
            assert!(
                !layout.can_drag(NSPoint::new(x, 16.), 1200.),
                "control x={x}"
            );
        }
        assert!(layout.can_drag(NSPoint::new(313., 5.), 1200.));
        for y in [0., 1., 2., 36., 40., 150.] {
            assert!(!layout.can_drag(NSPoint::new(932., y), 1200.));
        }
    }

    #[test]
    fn regions_move_with_webkit_zoom_but_buttons_and_native_edges_do_not() {
        let layout = row();
        for scale in [0.5, 0.8, 1., 1.1, 1.3, 2., 3.] {
            let test = |x, y| layout.can_drag(NSPoint::new(x, y), scale * 1200.);
            assert!(test(180. * scale, 17. * scale));
            assert!(!test(222. * scale, 17. * scale));
            assert!(!test(180. * scale, 37. * scale));
            assert!(!test(20., 12.));
            assert!(!test(180. * scale, 1.));
        }
    }

    #[test]
    fn reject_oversized_or_inconsistent_geometry() {
        for (width, height) in [(0., 36.), (f64::INFINITY, 36.), (600., -1.), (1000., 400.)] {
            assert!(!Layout {
                width,
                height,
                ..row()
            }
            .valid());
        }
        let mut layout = row();
        layout.controls.push([8., 0., 7., 10.]);
        assert!(!layout.valid());
        layout.controls = vec![[0., 0., 0., 0.]; 257];
        assert!(!layout.valid());
    }
}
