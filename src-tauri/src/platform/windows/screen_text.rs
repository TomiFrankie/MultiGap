// Reads the text on a client window with the recognizer that ships with
// Windows (Windows.Media.Ocr): Roblox draws its own buttons and exposes none of
// them to other programs, so their text is the only way to find them. Used only
// by the server change in the same window (commands/server_switch.rs).
//
// It only reads pixels already captured by `capture_client_bgra_print_only`:
// nothing is saved or sent anywhere.

/// A piece of text and its box, in pixels of the captured window area.
fn text_spot(text: String, boxes: &[windows::Foundation::Rect]) -> crate::TextSpot {
    let left = boxes.iter().map(|b| b.X).fold(f32::MAX, f32::min);
    let top = boxes.iter().map(|b| b.Y).fold(f32::MAX, f32::min);
    let right = boxes.iter().map(|b| b.X + b.Width).fold(0.0, f32::max);
    let bottom = boxes.iter().map(|b| b.Y + b.Height).fold(0.0, f32::max);
    crate::TextSpot { text, x: left, y: top, w: right - left, h: bottom - top }
}

/// The text in `bgra` (`width * height * 4` bytes, top to bottom).
pub fn read_screen_text(width: u32, height: u32, bgra: &[u8]) -> Result<Vec<crate::TextSpot>, String> {
    use windows::core::HSTRING;
    use windows::Globalization::Language;
    use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::Streams::DataWriter;

    let read = || -> windows::core::Result<Vec<crate::TextSpot>> {
        // The Roblox client is opened in English.
        let english = Language::CreateLanguage(&HSTRING::from("en-US"))?;
        let engine = if OcrEngine::IsLanguageSupported(&english)? {
            OcrEngine::TryCreateFromLanguage(&english)?
        } else {
            OcrEngine::TryCreateFromUserProfileLanguages()?
        };
        let writer = DataWriter::new()?;
        writer.WriteBytes(bgra)?;
        let bitmap = SoftwareBitmap::CreateCopyFromBuffer(
            &writer.DetachBuffer()?,
            BitmapPixelFormat::Bgra8,
            width as i32,
            height as i32,
        )?;
        let mut spots = Vec::new();
        for line in engine.RecognizeAsync(&bitmap)?.get()?.Lines()? {
            // Two buttons side by side can come as one line: a wide gap splits them.
            let mut text = String::new();
            let mut boxes: Vec<windows::Foundation::Rect> = Vec::new();
            for word in line.Words()? {
                let at = word.BoundingRect()?;
                if let Some(last) = boxes.last() {
                    if at.X - (last.X + last.Width) > 1.5 * last.Height.max(at.Height) {
                        spots.push(text_spot(std::mem::take(&mut text), &std::mem::take(&mut boxes)));
                    }
                }
                if !text.is_empty() {
                    text.push(' ');
                }
                text.push_str(&word.Text()?.to_string());
                boxes.push(at);
            }
            if !boxes.is_empty() {
                spots.push(text_spot(text, &boxes));
            }
        }
        Ok(spots)
    };
    read().map_err(|e| e.message())
}
