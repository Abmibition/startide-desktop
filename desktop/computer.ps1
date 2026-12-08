$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.Encoding]::UTF8
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;
public static class StarTideInput {
 [StructLayout(LayoutKind.Sequential)] public struct RECT {public int left,top,right,bottom;}
 [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT {public int dx,dy;public uint mouseData,dwFlags,time;public UIntPtr extra;}
 [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT {public ushort vk,scan;public uint flags,time;public UIntPtr extra;}
 [StructLayout(LayoutKind.Explicit)] struct INPUTUNION {[FieldOffset(0)]public MOUSEINPUT mouse;[FieldOffset(0)]public KEYBDINPUT key;}
 [StructLayout(LayoutKind.Sequential)] struct INPUT {public uint type;public INPUTUNION data;}
 public delegate bool EnumProc(IntPtr handle,IntPtr parameter);
 [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback,IntPtr parameter);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr handle);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr handle,StringBuilder text,int length);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr handle,out uint pid);
 [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr handle,out RECT rect);
 [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr handle);
 [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr handle,int command);
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
 [DllImport("user32.dll",SetLastError=true)] static extern uint SendInput(uint count,INPUT[] inputs,int size);
 public static void Init(){SetProcessDPIAware();}
 static void Send(INPUT input){if(SendInput(1,new INPUT[]{input},Marshal.SizeOf(typeof(INPUT)))!=1)throw new Exception("无法发送输入。目标软件若以管理员身份运行，请以相同权限手动启动 StarTide。");}
 static void Mouse(uint flags,int value=0){Send(new INPUT{type=0,data=new INPUTUNION{mouse=new MOUSEINPUT{dwFlags=flags,mouseData=unchecked((uint)value)}}});}
 static void Key(ushort vk,bool up){Send(new INPUT{type=1,data=new INPUTUNION{key=new KEYBDINPUT{vk=vk,flags=up?2u:0u}}});}
 public static object[] Windows(){var windows=new List<object>();EnumWindows((h,p)=>{if(!IsWindowVisible(h))return true;var title=new StringBuilder(1000);GetWindowText(h,title,title.Capacity);if(title.Length==0)return true;uint pid;GetWindowThreadProcessId(h,out pid);RECT rect;GetWindowRect(h,out rect);windows.Add(new {windowId=h.ToInt64().ToString(),title=title.ToString(),processId=pid,foreground=h==GetForegroundWindow(),left=rect.left,top=rect.top,width=rect.right-rect.left,height=rect.bottom-rect.top});return windows.Count<100;},IntPtr.Zero);return windows.ToArray();}
 public static void Focus(long id){IntPtr h=new IntPtr(id);ShowWindowAsync(h,9);Thread.Sleep(100);SetForegroundWindow(h);Thread.Sleep(200);if(GetForegroundWindow()!=h)throw new Exception("Windows 未允许切换焦点，请用户切换到目标窗口后重试。");}
 public static void Click(int x,int y,string button){if(!SetCursorPos(x,y))throw new Exception("无法移动鼠标。");uint down=button=="right"?8u:2u,up=button=="right"?16u:4u;for(int i=0;i<(button=="double"?2:1);i++){try{Mouse(down);Thread.Sleep(55);}finally{Mouse(up);}Thread.Sleep(70);}}
 public static void Drag(int x,int y,int toX,int toY){SetCursorPos(x,y);try{Mouse(2);for(int i=1;i<=20;i++){SetCursorPos(x+(toX-x)*i/20,y+(toY-y)*i/20);Thread.Sleep(20);}}finally{Mouse(4);}}
 public static void Scroll(int x,int y,int steps){SetCursorPos(x,y);Mouse(0x800,steps*120);}
 public static void Type(string text){foreach(char c in text){if(c=='\r')continue;if(c=='\n'){Key(13,false);Key(13,true);continue;}Send(new INPUT{type=1,data=new INPUTUNION{key=new KEYBDINPUT{scan=c,flags=4}}});Send(new INPUT{type=1,data=new INPUTUNION{key=new KEYBDINPUT{scan=c,flags=6}}});}}
 static ushort Code(string value){string s=value.Trim().ToUpperInvariant();switch(s){case "CTRL":case "CONTROL":return 17;case "SHIFT":return 16;case "ALT":return 18;case "WIN":case "META":return 91;case "ENTER":case "RETURN":return 13;case "ESC":case "ESCAPE":return 27;case "TAB":return 9;case "SPACE":return 32;case "BACKSPACE":return 8;case "DELETE":return 46;case "INSERT":return 45;case "HOME":return 36;case "END":return 35;case "PAGEUP":return 33;case "PAGEDOWN":return 34;case "LEFT":return 37;case "UP":return 38;case "RIGHT":return 39;case "DOWN":return 40;case "PLUS":return 187;case "MINUS":return 189;}int f;if(s.StartsWith("F")&&int.TryParse(s.Substring(1),out f)&&f>=1&&f<=24)return (ushort)(111+f);if(s.Length==1&&((s[0]>='A'&&s[0]<='Z')||(s[0]>='0'&&s[0]<='9')))return s[0];throw new Exception("不支持此快捷键："+value);}
 public static void Shortcut(string keys){string[] parts=keys.Split('+');if(parts.Length>5)throw new Exception("快捷键过长。");var pressed=new List<ushort>();try{foreach(string part in parts){ushort code=Code(part);Key(code,false);pressed.Add(code);Thread.Sleep(15);}}finally{pressed.Reverse();foreach(ushort code in pressed)Key(code,true);}}
}
'@
[StarTideInput]::Init()
while($null -ne ($taskLine=[Console]::ReadLine())){
 $taskId=''
 try{
  $taskRequest=$taskLine|ConvertFrom-Json
  $taskId=$taskRequest.id
  $taskArgs=$taskRequest.args
  $taskResult='操作已完成，请重新查看界面。'
  switch($taskRequest.action){
   'windows' {$taskResult=@([StarTideInput]::Windows())}
   'focus' {[StarTideInput]::Focus([long]$taskArgs.windowId)}
   'click' {[StarTideInput]::Click($taskArgs.x,$taskArgs.y,$taskArgs.button)}
   'drag' {[StarTideInput]::Drag($taskArgs.x,$taskArgs.y,$taskArgs.to.x,$taskArgs.to.y)}
   'scroll' {[StarTideInput]::Scroll($taskArgs.x,$taskArgs.y,$taskArgs.steps)}
   'type' {[StarTideInput]::Type($taskArgs.text)}
   'key' {[StarTideInput]::Shortcut($taskArgs.keys)}
   default {throw '未知电脑操作。'}
  }
  [Console]::WriteLine((@{id=$taskId;result=$taskResult}|ConvertTo-Json -Compress -Depth 8))
 }catch{[Console]::WriteLine((@{id=$taskId;error=$_.Exception.Message}|ConvertTo-Json -Compress -Depth 4))}
}
