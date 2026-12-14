//! Webview tweaks Tauri's config can't express.

/// Lets touchpad pinch gestures reach the page on Windows.
///
/// wry ties WebView2's pinch zoom to `zoomHotkeysEnabled`, which would also let Ctrl+wheel and
/// Ctrl+=/− zoom the whole UI. With it off, WebView2 swallows touchpad pinches, so the viewer
/// never sees the ctrl+wheel events it zooms PDFs with. This turns on pinch alone; the frontend
/// cancels every ctrl+wheel, so the UI itself is never page-scaled.
pub fn enable_pinch_zoom(window: &tauri::WebviewWindow) {
    #[cfg(windows)]
    {
        let scheduled = window.with_webview(|webview| {
            use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings5;
            use windows_core::Interface;

            // SAFETY: plain COM calls on the live controller Tauri hands us, on the main thread
            // (where `with_webview` runs its closure); every result is checked.
            let result = unsafe {
                webview
                    .controller()
                    .CoreWebView2()
                    .and_then(|core| core.Settings())
                    .and_then(|settings| settings.cast::<ICoreWebView2Settings5>())
                    .and_then(|settings| settings.SetIsPinchZoomEnabled(true))
            };
            if let Err(e) = result {
                eprintln!("[webview] could not enable pinch zoom: {e}");
            }
        });
        if let Err(e) = scheduled {
            eprintln!("[webview] could not enable pinch zoom: {e}");
        }
    }
    #[cfg(not(windows))]
    let _ = window;
}
