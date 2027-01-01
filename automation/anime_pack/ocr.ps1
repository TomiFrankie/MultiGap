# Reads "path|left|top|width|height|zoom" lines from standard input (width 0 = the
# whole picture) and answers each with one line of JSON:
# {"lines":[[text, x, y, width, height], ...]} or {"error": "..."}.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
[void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
[void][Windows.Storage.StorageFile, Windows.Foundation, ContentType = WindowsRuntime]
[void][Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Wait-Operation($operation, $type) {
    $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
    [void]$task.Wait(-1)
    $task.Result
}
$english = New-Object Windows.Globalization.Language 'en-US'
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($english)
if (-not $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
while ($null -ne ($request = [Console]::In.ReadLine())) {
    try {
        $path, $x, $y, $width, $height, $zoom = $request.Split('|')
        $zoom = [int]$zoom
        $file = Wait-Operation ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
        $stream = Wait-Operation ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
        try {
            $decoder = Wait-Operation ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
            $transform = New-Object Windows.Graphics.Imaging.BitmapTransform
            $transform.InterpolationMode = 'Fant'
            $transform.ScaledWidth = $decoder.PixelWidth * $zoom
            $transform.ScaledHeight = $decoder.PixelHeight * $zoom
            if ([int]$width) {
                $bounds = New-Object Windows.Graphics.Imaging.BitmapBounds
                $bounds.X = [int]$x * $zoom; $bounds.Y = [int]$y * $zoom; $bounds.Width = [int]$width * $zoom; $bounds.Height = [int]$height * $zoom
                $transform.Bounds = $bounds
            }
            $bitmap = Wait-Operation ($decoder.GetSoftwareBitmapAsync('Bgra8', 'Premultiplied', $transform, 'IgnoreExifOrientation', 'DoNotColorManage')) ([Windows.Graphics.Imaging.SoftwareBitmap])
            $result = Wait-Operation ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
        } finally { $stream.Dispose() }
        $lines = New-Object Collections.ArrayList
        foreach ($line in $result.Lines) {
            # A wide gap inside a line means two separate texts side by side.
            $text = ''; $left = 0; $top = 0; $right = 0; $bottom = 0
            foreach ($word in $line.Words) {
                $box = $word.BoundingRect
                if ($text -and ($box.X - $right) -gt 1.5 * $box.Height) {
                    [void]$lines.Add(@($text, $left, $top, ($right - $left), ($bottom - $top))); $text = ''
                }
                if (-not $text) { $text = $word.Text; $left = $box.X; $top = $box.Y; $right = $box.X + $box.Width; $bottom = $box.Y + $box.Height }
                else {
                    $text += ' ' + $word.Text
                    $top = [Math]::Min($top, $box.Y); $right = $box.X + $box.Width; $bottom = [Math]::Max($bottom, $box.Y + $box.Height)
                }
            }
            if ($text) { [void]$lines.Add(@($text, $left, $top, ($right - $left), ($bottom - $top))) }
        }
        [Console]::Out.WriteLine((ConvertTo-Json @{ lines = $lines } -Compress -Depth 4))
    } catch { [Console]::Out.WriteLine((ConvertTo-Json @{ error = "$_" } -Compress)) }
}
