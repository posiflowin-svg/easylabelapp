'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {apiPolicy}=require('../middleware/adminSecurity');
const id='a'.repeat(32);
function gate(path,method='GET',admin=false){
  const req={path,method,session:{adminAuthenticated:admin},accepts:()=>false};
  const result={passed:false,status:null,body:null};
  const res={set(){return this;},status(code){result.status=code;return this;},json(body){result.body=body;return this;}};
  apiPolicy(req,res,()=>{result.passed=true;});
  return result;
}
test('exact creator balance and job GET routes reach their own authentication',()=>{
  for(const prefix of ['/api/ai/label-creator','/api/ai/label-creator/test']){
    for(const suffix of ['/balance','/jobs/'+id]){
      assert.equal(gate(prefix+suffix).passed,true);
    }
  }
});
test('administrator, legacy credit and lookalike routes remain protected',()=>{
  for(const path of [
    '/api/ai/admin/dashboard','/api/ai/credits','/api/ai/credits/abc',
    '/api/ai/label-creator/admin/dashboard','/api/ai/label-creator/admin/metrics',
    '/api/ai/label-creator/test/admin','/api/ai/label-creator/balance/admin',
    '/api/ai/label-creator/test/jobs/invalid','/api/ai/label-creator/jobs/'+id+'/other',
    '/api/ai/label-creator/test','/api/ai/label-creator-other/balance','/api/admin/users',
    '/api/wallettransaction','/api/pos-enquiries/admin',
  ]){
    const r=gate(path);
    assert.equal(r.passed,false,path);
    assert.equal(r.status,401,path);
    assert.equal(r.body.code,'ADMIN_AUTH_REQUIRED',path);
    assert.equal(gate(path,'GET',true).passed,true,path);
  }
});
test('existing app-facing generation POST remains routed and private test still requires correct code',()=>{
  assert.equal(gate('/api/ai/label-creator/generate','POST').passed,true);
  assert.equal(gate('/api/ai/label-creator/test/generate','POST').passed,true);
  const policy=require('../ai-label-creator/test-policy');
  const now=Date.now(),code='b'.repeat(48);
  const env={AI_LABEL_CREATOR_TEST_ENABLED:'true',AI_LABEL_CREATOR_TEST_CODE:code,
    AI_LABEL_CREATOR_TEST_UNTIL:new Date(now+86400000).toISOString(),AI_LABEL_CREATOR_TEST_LIMIT:'15'};
  assert.throws(()=>policy.authorize('',env,now),{code:'TEST_CODE_INVALID'});
  assert.throws(()=>policy.authorize('AI-Test '+code,{},now),{code:'TEST_DISABLED'});
  assert.equal(policy.authorize('AI-Test '+code,env,now).limit,15);
});
