const {test}=require('node:test');
const assert=require('node:assert/strict');
const {updateArguments}=require('../../desktop/install-update.cjs');
test('in-app update targets the running install, waits for its process and uses silent update mode',()=>{
 assert.deepEqual(updateArguments({executable:'C:\\My Apps\\StarTide\\StarTide.exe',pid:54321}),['/S','/UPDATE','/WAITPID=54321','/TARGET=','C:\\My Apps\\StarTide']);
 assert.throws(()=>updateArguments({executable:'C:\\Windows\\explorer.exe',pid:1}));assert.throws(()=>updateArguments({executable:'StarTide.exe',pid:1}));assert.throws(()=>updateArguments({executable:'C:\\App\\StarTide.exe',pid:-1}));
});
