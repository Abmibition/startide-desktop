param([string]$OutputPath)
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$synthesizerType = [Windows.Media.SpeechSynthesis.SpeechSynthesizer,Windows.Media.SpeechSynthesis,ContentType=WindowsRuntime]
$streamType = [Windows.Media.SpeechSynthesis.SpeechSynthesisStream,Windows.Media.SpeechSynthesis,ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
$text = [Console]::In.ReadToEnd()
$synthesizer = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
try {
    if ($text -match '[一-鿿]') {
        $voice = $synthesizerType::AllVoices | Where-Object { $_.Language -like 'zh-*' } | Select-Object -First 1
        if (!$voice) { throw 'Windows 尚未安装中文语音，请在系统语言设置中添加中文语音包。' }
        $synthesizer.Voice = $voice
    }
    $operation = $synthesizer.SynthesizeTextToStreamAsync($text)
    $task = $asTask.MakeGenericMethod($streamType).Invoke($null, @($operation))
    $speechStream = $task.GetAwaiter().GetResult()
    try {
        $inputStream = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($speechStream.GetInputStreamAt(0))
        $memory = New-Object System.IO.MemoryStream
        try {
            $inputStream.CopyTo($memory)
            if ($OutputPath) { [System.IO.File]::WriteAllBytes($OutputPath, $memory.ToArray()) }
            else {
                $memory.Position = 0
                $player = New-Object System.Media.SoundPlayer($memory)
                try { $player.PlaySync() } finally { $player.Dispose() }
            }
        } finally { $memory.Dispose(); $inputStream.Dispose() }
    } finally { $speechStream.Dispose() }
} finally { $synthesizer.Dispose() }
