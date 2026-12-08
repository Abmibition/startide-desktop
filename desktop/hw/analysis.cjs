const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {run,windows} = require('./process.cjs');

// 由生产阶跃的时间轴计算指标，串口到达主机的批次时间不能替代采样时间。
const STEP = `
if len(rows) < 3:
    raise ValueError("没有足够的 t,target,actual,output 采样")
start = 0
for i in range(1, len(rows)):
    if rows[i][1] != rows[i-1][1]:
        start = i
base = rows[start-1][2] if start else 0.0
r = rows[start:]
target = r[-1][1]
span = target-base
if span == 0 or len(r) < 3:
    raise ValueError("输入没有可测量的阶跃")
x = [p[0]-r[0][0] for p in r]
y = [(p[2]-base)/span for p in r]
def cross(level):
    for i in range(len(y)):
        if y[i] >= level:
            if i == 0:
                return x[0]
            return x[i-1]+(x[i]-x[i-1])*(level-y[i-1])/(y[i]-y[i-1])
    return None
lo, hi = cross(0.1), cross(0.9)
outside = [i for i in range(len(y)) if abs(y[i]-1) > 0.02]
settled = (x[outside[-1]+1] if outside[-1]+1 < len(x) else None) if outside else 0.0
steady = mean([p[2] for p in r[-max(1,len(r)//10):]])
peaks = []
peak = None
armed = True
for i in range(len(y)):
    if y[i] > 1.02 and armed:
        if peak is None or y[i] > y[peak]:
            peak = i
    if peak is not None and y[i] <= 1:
        peaks.append(x[peak])
        peak = None
        armed = False
    if y[i] < 0.98:
        armed = True
periods = [peaks[i]-peaks[i-1] for i in range(1,len(peaks))]
result = {"samples":len(r),"overshootPct":max(0.0,(max(y)-1)*100),
          "riseSeconds":hi-lo if hi is not None and lo is not None else None,
          "settlingSeconds":settled,"steadyError":target-steady,
          "steadyErrorPct":abs((target-steady)/span)*100,
          "oscillationPeriodSeconds":median(periods) if periods else None}
`;

// 只运行数值分析所需的 Python 子集。解释器由空环境、隔离模式启动；宿主先读原始数据，再用 stdin 交给子进程。
// 语法、函数和属性使用正名单：不给模型导入模块、解释新代码、打开文件、启动进程或访问套接字的入口。
const WORKER = `
import ast, base64, builtins, json, math, os, statistics, sys
if os.name == 'posix':
    import resource
    resource.setrlimit(resource.RLIMIT_AS,(256*1024*1024,256*1024*1024))
    resource.setrlimit(resource.RLIMIT_CORE,(0,0))
request=json.load(sys.stdin)
source=request["code"]
allowed=set("""Module Expr Assign AugAssign FunctionDef arguments arg Return If IfExp For While Break Continue Pass Raise
Constant Name Load Store List Tuple Dict Subscript Slice ListComp DictComp GeneratorExp comprehension
BinOp UnaryOp BoolOp Compare Add Sub Mult Div FloorDiv Mod Pow USub UAdd And Or Not Eq NotEq Lt LtE Gt GtE In NotIn Is IsNot
Call Attribute keyword""".split())
safe={k:getattr(builtins,k) for k in "abs all any bool dict enumerate float int len list max min range reversed round sorted str sum tuple zip ValueError".split()}
safe.update({k:getattr(math,k) for k in "sqrt sin cos tan exp log log10 floor ceil isfinite pi".split()})
safe.update({k:getattr(statistics,k) for k in "mean median pstdev stdev variance".split()})
tree=ast.parse(source)
functions={n.name for n in ast.walk(tree) if isinstance(n,ast.FunctionDef)}
methods={"append","split","strip","startswith","endswith","get","items","values","keys","count","index"}
for n in ast.walk(tree):
    if type(n).__name__ not in allowed:
        raise ValueError("不支持的分析语法 "+type(n).__name__)
    if isinstance(n,(ast.Name,ast.arg,ast.FunctionDef)):
        name=n.id if isinstance(n,ast.Name) else n.arg if isinstance(n,ast.arg) else n.name
        if name.startswith("_"):
            raise ValueError("分析不能访问内部名称")
    if isinstance(n,ast.FunctionDef) and (n.decorator_list or n.returns or getattr(n,'type_params',None)):
        raise ValueError("分析函数不接受装饰器或类型注解")
    if isinstance(n,ast.Attribute) and (n.attr not in methods or not isinstance(n.ctx,ast.Load)):
        raise ValueError("不支持的分析属性 "+n.attr)
    if isinstance(n,ast.Call) and not (isinstance(n.func,ast.Name) and n.func.id in safe.keys()|functions or isinstance(n.func,ast.Attribute) and n.func.attr in methods):
        raise ValueError("分析只能调用已公开的数值函数")
samples=request["samples"]
lines=[p["text"] for p in samples if "text" in p]
rows=[]
for line in lines:
    try:
        values=[float(v) for v in line.split(",")]
        if values and all(math.isfinite(v) for v in values):
            rows.append(values)
    except ValueError:
        pass
media=[{"kind":p.get("kind"),"name":m.get("name"),"mime":m.get("mime"),"data":base64.b64decode(m["data"],validate=True)} for p in samples for m in p.get("media",[])]
scope={"__builtins__":safe,"rows":rows,"samples":samples,"lines":lines,"media":media}
program=compile(tree,"<experiment>","exec")
if sys.platform.startswith("linux") and os.uname().machine == "x86_64":
    # 解释器已装入，运算只需现有管道、内存和时钟。内核正名单禁止新开文件、网络、子进程和文件系统修改。
    import ctypes
    class Filter(ctypes.Structure):
        _fields_=[("code",ctypes.c_ushort),("jt",ctypes.c_ubyte),("jf",ctypes.c_ubyte),("k",ctypes.c_uint)]
    class Program(ctypes.Structure):
        _fields_=[("length",ctypes.c_ushort),("instructions",ctypes.POINTER(Filter))]
    allow=0x7fff0000
    deny=0x00050001
    instructions=[Filter(0x20,0,0,4),Filter(0x15,1,0,0xc000003e),Filter(0x06,0,0,deny),Filter(0x20,0,0,0)]
    for number in (0,1,3,5,8,9,10,11,12,15,25,60,202,228,231):
        instructions.extend((Filter(0x15,0,1,number),Filter(0x06,0,0,allow)))
    instructions.append(Filter(0x06,0,0,deny))
    array=(Filter*len(instructions))(*instructions)
    rule=Program(len(array),array)
    libc=ctypes.CDLL(None,use_errno=True)
    resource.setrlimit(resource.RLIMIT_NOFILE,(0,0))
    if libc.prctl(38,1,0,0,0) or libc.prctl(22,2,ctypes.byref(rule),0,0):
        raise RuntimeError("无法启动内核分析隔离")
def audit(event,args):
    if event.startswith(("open","socket.","subprocess.","ctypes.","os.","import","sys.set")):
        raise PermissionError("分析不能访问系统资源")
sys.addaudithook(audit)
exec(program,scope)
answer=json.dumps(scope["result"],allow_nan=False,ensure_ascii=True)
if len(answer)>30000:
    raise ValueError("指标过大，请汇总后返回")
print(answer)
`;
async function interpreter(project) {
  // Windows 通过短名启动时会先搜工作目录。只取宿主已配置的绝对安装路径，排除临时目录和本次工程。
  const dirs=windows?(process.env.PATH || '').split(path.delimiter):['/usr/bin','/usr/local/bin'];
  const excluded=await Promise.all([os.tmpdir(),project].filter(Boolean).map(dir=>fs.realpath(dir)));
  for (const entry of dirs) {
    const dir=entry.replace(/^"|"$/g,'');
    if (!path.isAbsolute(dir)) continue;
    const exe=await fs.realpath(path.join(dir,windows?'python.exe':'python3')).catch(()=>null);
    if (!exe || excluded.some(base=>{
      const relative=path.relative(base,exe);
      return relative!=='..' && !relative.startsWith('..'+path.sep) && !path.isAbsolute(relative);
    })) continue;
    try {await fs.access(exe,fs.constants.X_OK);if ((await fs.stat(exe)).isFile()) return exe;} catch {}
  }
  throw new Error('找不到可用于实验分析的 Python 3 安装。');
}
async function analyze(file,analysis='step_response',signal,project) {
  const spec=typeof analysis === 'string' ? {code:analysis} : analysis || {};
  const code=!spec.code || ['step','step_response'].includes(spec.code) ? STEP : spec.code;
  const seconds=spec.timeoutSeconds === undefined ? 5 : spec.timeoutSeconds;
  if (typeof code !== 'string' || code.length>30000 || seconds !== null && (!Number.isFinite(seconds) || seconds<=0)) throw new Error('分析程序或时长无效。');
  if ((await fs.stat(file)).size>32*1024*1024) throw new Error('本次采集超过 32 MB，原始文件已完整保留，请分段分析。');
  const raw=await fs.readFile(file,'utf8');
  const samples=raw.trim().split('\n').filter(Boolean).map(line=>JSON.parse(line));
  // Python 启动前不继承项目的 PATH/PYTHONPATH、凭据或工作目录，-I -S 禁止加载用户包和项目模块。
  const env=windows?{SystemRoot:process.env.SystemRoot,TEMP:os.tmpdir()}: {LANG:'C.UTF-8'};
  const executable=await interpreter(project);
  const result=await run(executable,['-I','-S','-X','utf8','-c',WORKER],{cwd:os.tmpdir(),env,signal,seconds,separateStdout:true,input:JSON.stringify({samples,code})});
  if (!result.ok) throw new Error('实验分析失败：'+result.output.trim().split('\n').at(-1));
  if (!result.stdout.trim()) throw new Error('分析程序没有给出指标。');
  const metrics=JSON.parse(result.stdout);
  const rawLines=samples.filter(s=>typeof s.text==='string').map(s=>s.text.split(','));
  const points=rawLines.filter(p=>p.length>=2 && p.every(v=>v.trim() && Number.isFinite(Number(v)))).map(p=>p.map(Number));
  const header=rawLines.find(p=>points.length && p.length===points[0].length && p.every(v=>/^[a-zA-Z_][\w .%-]*$/.test(v.trim())));
  const columns=header || (points[0] || []).map((_v,i)=>'列 '+(i+1));
  const stride=Math.max(1,Math.ceil(points.length/240));
  return {metrics,chart:{columns,points:points.filter((_p,i)=>i%stride===0 || i===points.length-1)}};
}
module.exports={analyze,STEP};
