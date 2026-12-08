param([string]$Directory)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public static class TestDpi { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }'
[void][TestDpi]::SetProcessDPIAware()
$form=New-Object Windows.Forms.Form
$form.Text='StarTide Computer Verification'
$form.StartPosition='Manual';$form.Location=New-Object Drawing.Point(160,140);$form.ClientSize=New-Object Drawing.Size(500,320)
$text=New-Object Windows.Forms.RichTextBox;$text.Location=New-Object Drawing.Point(20,25);$text.Size=New-Object Drawing.Size(450,32);$form.Controls.Add($text)
$script:keys=New-Object Collections.Generic.List[string]
$text.Add_KeyDown({param($sender,$eventArgs)$script:keys.Add([string]$eventArgs.KeyData)})
$pad=New-Object Windows.Forms.Panel;$pad.Location=New-Object Drawing.Point(20,85);$pad.Size=New-Object Drawing.Size(450,130);$pad.BackColor=[Drawing.Color]::LightBlue;$form.Controls.Add($pad)
$script:dragged=$false;$script:down=$false
$pad.Add_MouseDown({$script:down=$true})
$pad.Add_MouseMove({if($script:down){$script:dragged=$true;$pad.BackColor=[Drawing.Color]::LightGreen}})
$pad.Add_MouseUp({$script:down=$false})
$save=New-Object Windows.Forms.Button;$save.Text='Save verification';$save.Location=New-Object Drawing.Point(20,250);$save.Size=New-Object Drawing.Size(180,38);$form.Controls.Add($save)
$save.Add_Click({@{text=$text.Text;dragged=$script:dragged;keys=@($script:keys.ToArray())}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $Directory 'result.json') -Encoding UTF8})
$form.Add_Shown({
 $points=@{}
 foreach($item in @(@('input',$text,15,12),@('dragStart',$pad,25,35),@('dragEnd',$pad,200,90),@('save',$save,55,15))){$point=$item[1].PointToScreen((New-Object Drawing.Point($item[2],$item[3])));$points[$item[0]]=@{x=$point.X;y=$point.Y}}
 @{windowId=$form.Handle.ToInt64().ToString();points=$points}|ConvertTo-Json -Depth 5|Set-Content -LiteralPath (Join-Path $Directory 'ready.json') -Encoding UTF8
})
[Windows.Forms.Application]::Run($form)
