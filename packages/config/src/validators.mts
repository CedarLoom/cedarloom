/* oxlint-disable */
// @ts-nocheck
// Written by .github/scripts/skills-doc.mjs from the forms in packages/config/src (forms.mts): each form's validator and the hash of its form.
export type Failure = { instancePath: string; params: { additionalProperty?: string; missingProperty?: string } };
type Validator = { form: string; check: { (value: unknown): boolean; errors?: Failure[] | null } };
export const validators: Record<string, Validator | undefined> = {
  "mode": { form: '0bb58be5d6f022892054d9944a3b7e7b95bb807e0e084f52b435e4b5b0ce0d36', check: validate52 },
  "labels": { form: 'd5a34de2f7863da291943725d4adadb7c5fccdb23cfbaa922171c50006cf377b', check: validate53 },
  "guard": { form: '6331455edb64273532eba6ab63c6d84099e364a842a4f53df37978f2aacfad6a', check: validate75 },
  "dispatchWorkflows": { form: '314b7b774741837defce363d9c2a1f2a8f99e5c7420a9174520a9cc7cd364886', check: validate76 },
  "monitor": { form: 'c1db19d9ab75e619f0b30454efbe5f3f21e86b92fd52bab249b418262f2cceff', check: validate77 },
  "kaizen": { form: 'c90f75cbf1b72ad75a111c0a27f2d2fe57b951d2810ec1354fbb15bb97927731', check: validate78 },
  "scoring": { form: '8043bbf1920f36dff2fedff555c435870f00d2c7e34b3882caa87e11cc88e505', check: validate83 },
  "bench": { form: 'e061e3c15d64a9926132523007c200c88372ea4ee45353e0b28996c1328d07b0', check: validate84 },
  "merge": { form: '7cb541e84f226754a46c21c79f131fa2898354e1242456e6fd1c162bce319553', check: validate88 },
  "reviewSpecs": { form: 'bc481abc2d4ebc5c6fa4c2d2c118bf817aab845973199f10ca6d3f9ebbbc70a7', check: validate89 },
  "reviewFindings": { form: 'c19b2a5c4c6983a6ecb8403f125db826800d7c9c898b9da5ad8b2f8787bfc0e8', check: validate90 },
  "decisions": { form: 'f79ebf4db3e07c2590881e693f463e530e873013728e03a241a90136a903e9ad', check: validate91 },
  "sensitivePaths": { form: 'c752fba4fe1fb241282bfe55f37640e82cc87aa298cf186d422a6d2f7adefa4a', check: validate92 },
  "ownerPaths": { form: '6191cfd89ee42e3771675cff07e4c1e832e7b2c4861dfcda0253215e44b9253f', check: validate95 },
  "generated": { form: '7b4fe825e3fdfd5c40f0a33bdacdfc3d4f9a66d7841e03e257b2af3ef0136913', check: validate107 },
  "trustedAuthors": { form: '5697569021e2570bc711adc92aa8dc0c90d76d6dc515f09f2c9a737b35c750e6', check: validate108 },
  "reviewBots": { form: '620c1070f0b61a2aa09977f70b7b548abca8105f3df62a0803014e5194834909', check: validate109 },
  "resumeOnReply": { form: '7cb541e84f226754a46c21c79f131fa2898354e1242456e6fd1c162bce319553', check: validate112 },
  "stacks": { form: '7cb541e84f226754a46c21c79f131fa2898354e1242456e6fd1c162bce319553', check: validate113 },
  "daysKept": { form: '5d897f94fe07db823ebd186c3a74e6b4b970b744140bc24179590b419472276c', check: validate114 },
  "branchRules": { form: '485893b0c70b5fa8440f25c392bd54c906d6e87af19b3a5d4c1653432fa6bb10', check: validate115 },
  "flow": { form: 'd55f3f4d0e0c70cd73cc57cd072c69ba9d3cfd3bd5c820aae34b00f84d322d42', check: validate123 },
  "gate": { form: 'a913c52ebb240d38eb7115fbfacbf16df7f864489ee0aa436e91cc0bd8be120a', check: validate133 },
  "providers": { form: '9eb12f0e90b22298fa8104398722dcc3b83c2c7fca66d20566037659580ce700', check: validate134 },
  "alerts": { form: '9abe83b9dfb9f693682a9ab0b729027b34c8142e2401a49ab9f50a0ae8f3d46e', check: validate138 },
  "notify": { form: '3a485b24659359a28f4cf4a673545d4a4a50b0428ae3651bc8c5fb6c99d0d260', check: validate139 },
  "accounts": { form: '5fba2fb68bb226fa979746ed25d80578facf563446ef77cc5ae23ce2f30d9344', check: validate142 },
  "usage": { form: '0572ed5154c0599e97681d1658997f8bd7aa21ee1b6e416e7008531f70f2a102', check: validate151 },
  "pluginAgent": { form: 'bee2cf06cc74454f96f01939eb419167fcb5295b1740f83761a984a3978c7071', check: validate161 },
  "workerPermissionMode": { form: '2173dcbfdc1015e51c425acf9e9d5072874a28ad295ed9c02cec8c16d7a06fd8', check: validate162 },
  "workers": { form: '32bcde6df55eb1d7c67998a921cf764092397abae91442fd9ed84d0aede8cf78', check: validate163 },
  "session": { form: '1ebf1555b2944c4cc4a585c1b3c82cf19488458f73b5dabc01c7ef64cb4aee6e', check: validate178 },
  "sandbox": { form: '9f4b391a05f6d099ffd6fc9b5f41f052115263e13be5ef0f4e46c8686d08df12', check: validate180 },
  "sandboxDomains": { form: 'b73a933165952216e79c96f78f7e2a11bb79d8b0bb2098fd2df4b84514eb55c4', check: validate181 },
  "sandboxNetwork": { form: '4243c250ede3bc8b331d46d55f2f18e74a943c8f5ed1797283507b5f9194ef49', check: validate182 },
  "terminalCommand": { form: 'b596b806f48c2b5d2afd77db3d3aff79964cefcf157d6b992ecdcddffc0ca877', check: validate183 },
  "worktreesBesideClone": { form: '7cb541e84f226754a46c21c79f131fa2898354e1242456e6fd1c162bce319553', check: validate184 },
  "containerEngine": { form: '3541b71a0c686aa81e732b0615316b520b1dab175c8a77eb90bc43ebadce2fdd', check: validate185 },
  "caps": { form: 'e36c1c6c1a2a36d91ad82a10e0df5776a91421f6b2032e132d2f2423bff0b9cd', check: validate186 },
  "maxWorkers": { form: '7f0e8767488f652292c08c4294e60d8e12853448bd2c764aba5a822b03eae20b', check: validate189 },
  "maxOpenPullRequests": { form: '6d892361aa31ee8d9b24f2664292e55b80ec39d415f24249d2d8cfe58d469b4d', check: validate192 },
  "maxNeedsOwner": { form: '6d892361aa31ee8d9b24f2664292e55b80ec39d415f24249d2d8cfe58d469b4d', check: validate193 },
  "mergeHours": { form: '4a12e7f678110fdeda2938081187cbe2c38581ffd5a89a9e6b437a700ccfd10e', check: validate194 },
  "sessionHours": { form: 'cb548d4e5187862c7e69cabe9e832ae03cec853dc2a272ddbfa924c2e89a6996', check: validate196 },
  "watch": { form: '6ba81800512b083f6dcded181e22ee1cf7c8270026d5eb4a6a7c803e8ad45ca4', check: validate197 },
  "app": { form: 'f0aaade8dd1ad50a4e269521e5151d9388eb1c19bf060a12f5fda66fee60c3ac', check: validate198 },
  "priority": { form: '4d415d799e8d8a6fe205d517f6eb0f7e0acae5055e2f23465d4b99211d54d5d9', check: validate202 },
  "limits": { form: '5177a88a1847e2bf2cb0d29db4073c88c093c821939279615dc2dd994576cc04', check: validate203 },
  "watch.owners": { form: '3772a9a2c3bd967cf8fe2446b70ea920a828268830a1e6b3922ea7cce89558e5', check: validate206 },
  "watch.repos": { form: '5087d054c2b48bf11b37c520486482570922c67d946466e37972ff889c1faf2d', check: validate214 },
  "watch.areas": { form: '652032964bb689194326f624db24cf15f16f0c9ce06633492739e451738298f3', check: validate218 },
  "flow.select": { form: '91532659abba0451073f97dc39205db8d754f3e071d7e4acf1c7dc3e2cdc9784', check: validate221 },
  "flow.triggers": { form: '88e95e6b743519ab0762bbec5b65b34a5b2eea15b5fc2227ef88f98c48048942', check: validate226 },
};
function joined(all, more) {
  if (all === null) return more;
  for (const failure of more) all.push(failure);
  return all;
}



function validate52(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!((data === "here") || (data === "away"))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate52.errors = vErrors;
return errors === 0;
}


const schema20 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"ready":{"$ref":"shared0"},"session":{"$ref":"shared0"},"needsHuman":{"$ref":"shared0"},"decision":{"$ref":"shared0"},"triage":{"$ref":"shared0"},"shape":{"$ref":"shared0"},"refine":{"$ref":"shared0"},"plan":{"$ref":"shared0"},"planAccepted":{"$ref":"shared0"},"deferred":{"$ref":"shared0"},"followUp":{"$ref":"shared0"},"removalOk":{"$ref":"shared0"},"fromBacklog":{"$ref":"shared0"},"fromMaintain":{"$ref":"shared0"},"fromImprove":{"$ref":"shared0"},"uncapped":{"$ref":"shared0"},"model":{"$ref":"shared0"},"effort":{"$ref":"shared0"},"vendor":{"$ref":"shared0"},"risk":{"$ref":"shared0"}}};
const func0 = Object.prototype.hasOwnProperty;
const pattern3 = new RegExp("^//", "u");
const pattern4 = new RegExp("^(?![\\s-])(?!.*\\s$)[^,\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]{1,50}$", "u");

function validate54(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data === "string"){
if(!pattern4.test(data)){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
else {
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
validate54.errors = vErrors;
return errors === 0;
}


function validate53(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((func0.call(schema20.properties, key0)) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.ready !== undefined && func0.call(data, "ready")){
if(!(validate54(data.ready, {instancePath:instancePath+"/ready",parentData:data,parentDataProperty:"ready",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate54.errors);
errors = vErrors.length;
}
}
if(data.session !== undefined && func0.call(data, "session")){
if(!(validate54(data.session, {instancePath:instancePath+"/session",parentData:data,parentDataProperty:"session",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate54.errors);
errors = vErrors.length;
}
}
if(data.needsHuman !== undefined && func0.call(data, "needsHuman")){
if(!(validate54(data.needsHuman, {instancePath:instancePath+"/needsHuman",parentData:data,parentDataProperty:"needsHuman",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate54.errors);
errors = vErrors.length;
}
}
if(data.decision !== undefined && func0.call(data, "decision")){
if(!(validate54(data.decision, {instancePath:instancePath+"/decision",parentData:data,parentDataProperty:"decision",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate54.errors);
errors = vErrors.length;
}
}
if(data.triage !== undefined && func0.call(data, "triage")){
if(!(validate54(data.triage, {instancePath:instancePath+"/triage",parentData:data,parentDataProperty:"triage",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate54.errors);
errors = vErrors.length;
}
}
if(data.shape !== undefined && func0.call(data, "shape")){
if(!(validate54(data.shape, {instancePath:instancePath+"/shape",parentData:data,parentDataProperty:"shape",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate54.errors);
errors = vErrors.length;
}
}
if(data.refine !== undefined && func0.call(data, "refine")){
if(!(validate54(data.refine, {instancePath:instancePath+"/refine",parentData:data,parentDataProperty:"refine",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate54.errors);
errors = vErrors.length;
}
}
if(data.plan !== undefined && func0.call(data, "plan")){
if(!(validate54(data.plan, {instancePath:instancePath+"/plan",parentData:data,parentDataProperty:"plan",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate54.errors);
errors = vErrors.length;
}
}
if(data.planAccepted !== undefined && func0.call(data, "planAccepted")){
if(!(validate54(data.planAccepted, {instancePath:instancePath+"/planAccepted",parentData:data,parentDataProperty:"planAccepted",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate54.errors);
errors = vErrors.length;
}
}
if(data.deferred !== undefined && func0.call(data, "deferred")){
if(!(validate54(data.deferred, {instancePath:instancePath+"/deferred",parentData:data,parentDataProperty:"deferred",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate54.errors);
errors = vErrors.length;
}
}
if(data.followUp !== undefined && func0.call(data, "followUp")){
if(!(validate54(data.followUp, {instancePath:instancePath+"/followUp",parentData:data,parentDataProperty:"followUp",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate54.errors);
errors = vErrors.length;
}
}
if(data.removalOk !== undefined && func0.call(data, "removalOk")){
if(!(validate54(data.removalOk, {instancePath:instancePath+"/removalOk",parentData:data,parentDataProperty:"removalOk",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate54.errors);
errors = vErrors.length;
}
}
if(data.fromBacklog !== undefined && func0.call(data, "fromBacklog")){
if(!(validate54(data.fromBacklog, {instancePath:instancePath+"/fromBacklog",parentData:data,parentDataProperty:"fromBacklog",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate54.errors);
errors = vErrors.length;
}
}
if(data.fromMaintain !== undefined && func0.call(data, "fromMaintain")){
if(!(validate54(data.fromMaintain, {instancePath:instancePath+"/fromMaintain",parentData:data,parentDataProperty:"fromMaintain",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate54.errors);
errors = vErrors.length;
}
}
if(data.fromImprove !== undefined && func0.call(data, "fromImprove")){
if(!(validate54(data.fromImprove, {instancePath:instancePath+"/fromImprove",parentData:data,parentDataProperty:"fromImprove",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate54.errors);
errors = vErrors.length;
}
}
if(data.uncapped !== undefined && func0.call(data, "uncapped")){
if(!(validate54(data.uncapped, {instancePath:instancePath+"/uncapped",parentData:data,parentDataProperty:"uncapped",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate54.errors);
errors = vErrors.length;
}
}
if(data.model !== undefined && func0.call(data, "model")){
if(!(validate54(data.model, {instancePath:instancePath+"/model",parentData:data,parentDataProperty:"model",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate54.errors);
errors = vErrors.length;
}
}
if(data.effort !== undefined && func0.call(data, "effort")){
if(!(validate54(data.effort, {instancePath:instancePath+"/effort",parentData:data,parentDataProperty:"effort",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate54.errors);
errors = vErrors.length;
}
}
if(data.vendor !== undefined && func0.call(data, "vendor")){
if(!(validate54(data.vendor, {instancePath:instancePath+"/vendor",parentData:data,parentDataProperty:"vendor",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate54.errors);
errors = vErrors.length;
}
}
if(data.risk !== undefined && func0.call(data, "risk")){
if(!(validate54(data.risk, {instancePath:instancePath+"/risk",parentData:data,parentDataProperty:"risk",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate54.errors);
errors = vErrors.length;
}
}
}
else {
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
validate53.errors = vErrors;
return errors === 0;
}


const pattern7 = new RegExp("^(?!\\/\\/)", "u");
const pattern11 = new RegExp("^(?=.*\\S)[^\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]{1,500}$", "u");

function validate75(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((key0 === "rules") || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.rules !== undefined && func0.call(data, "rules")){
let data0 = data.rules;
if(data0 && typeof data0 == "object" && !Array.isArray(data0)){
for(const key1 of Object.keys(data0)){
if(!((pattern3.test(key1)) || (pattern7.test(key1)))){
const err1 = {instancePath:instancePath+"/rules",params:{additionalProperty: key1}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
for(const key3 of Object.keys(data0)){
if(pattern7.test(key3)){
let data1 = data0[key3];
if(data1 && typeof data1 == "object" && !Array.isArray(data1)){
for(const key4 of Object.keys(data1)){
if(!((((key4 === "enabled") || (key4 === "action")) || (key4 === "reason")) || (pattern3.test(key4)))){
const err2 = {instancePath:instancePath+"/rules/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),params:{additionalProperty: key4}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
if(data1.enabled !== undefined && func0.call(data1, "enabled")){
if(typeof data1.enabled !== "boolean"){
const err3 = {instancePath:instancePath+"/rules/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/enabled",params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
}
if(data1.action !== undefined && func0.call(data1, "action")){
let data3 = data1.action;
if(!(((data3 === "refuse") || (data3 === "ask")) || (data3 === "allow"))){
const err4 = {instancePath:instancePath+"/rules/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/action",params:{}};
vErrors = joined(vErrors, [err4]);
errors++;
}
}
if(data1.reason !== undefined && func0.call(data1, "reason")){
let data4 = data1.reason;
if(typeof data4 === "string"){
if(!pattern11.test(data4)){
const err5 = {instancePath:instancePath+"/rules/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/reason",params:{}};
vErrors = joined(vErrors, [err5]);
errors++;
}
}
else {
const err6 = {instancePath:instancePath+"/rules/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/reason",params:{}};
vErrors = joined(vErrors, [err6]);
errors++;
}
}
}
else {
const err7 = {instancePath:instancePath+"/rules/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),params:{}};
vErrors = joined(vErrors, [err7]);
errors++;
}
}
}
}
else {
const err8 = {instancePath:instancePath+"/rules",params:{}};
vErrors = joined(vErrors, [err8]);
errors++;
}
}
}
else {
const err9 = {instancePath,params:{}};
vErrors = joined(vErrors, [err9]);
errors++;
}
validate75.errors = vErrors;
return errors === 0;
}


const pattern12 = new RegExp("^[A-Za-z0-9_][A-Za-z0-9._-]*\\.ya?ml$", "u");

function validate76(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(Array.isArray(data)){
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
let data0 = data[i0];
if(typeof data0 === "string"){
if(!pattern12.test(data0)){
const err0 = {instancePath:instancePath+"/" + i0,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
else {
const err1 = {instancePath:instancePath+"/" + i0,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
}
else {
const err2 = {instancePath,params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
validate76.errors = vErrors;
return errors === 0;
}



function validate77(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((((((key0 === "folder") || (key0 === "scripts")) || (key0 === "mishaps")) || (key0 === "context")) || (key0 === "issues")) || (key0 === "otel")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.scripts !== undefined && func0.call(data, "scripts")){
if(typeof data.scripts !== "boolean"){
const err1 = {instancePath:instancePath+"/scripts",params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
if(data.mishaps !== undefined && func0.call(data, "mishaps")){
if(typeof data.mishaps !== "boolean"){
const err2 = {instancePath:instancePath+"/mishaps",params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
if(data.context !== undefined && func0.call(data, "context")){
if(typeof data.context !== "boolean"){
const err3 = {instancePath:instancePath+"/context",params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
}
if(data.issues !== undefined && func0.call(data, "issues")){
if(typeof data.issues !== "boolean"){
const err4 = {instancePath:instancePath+"/issues",params:{}};
vErrors = joined(vErrors, [err4]);
errors++;
}
}
if(data.otel !== undefined && func0.call(data, "otel")){
if(typeof data.otel !== "boolean"){
const err5 = {instancePath:instancePath+"/otel",params:{}};
vErrors = joined(vErrors, [err5]);
errors++;
}
}
}
else {
const err6 = {instancePath,params:{}};
vErrors = joined(vErrors, [err6]);
errors++;
}
validate77.errors = vErrors;
return errors === 0;
}


const pattern16 = new RegExp("^(?!.*\\.[Gg][Ii][Tt](?:#|$))[A-Za-z0-9_][A-Za-z0-9._-]*(?:\\/(?!\\.\\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,2}$", "u");

function validate79(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!(((typeof data == "number") && (!(data % 1) && !isNaN(data))) && (isFinite(data)))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
if((typeof data == "number") && (isFinite(data))){
if(data > 9007199254740991 || isNaN(data)){
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
if(data < 1 || isNaN(data)){
const err2 = {instancePath,params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
validate79.errors = vErrors;
return errors === 0;
}

const pattern17 = new RegExp("^([01]\\d|2[0-3]):([0-5]\\d)-([01]\\d|2[0-3]):([0-5]\\d)$", "u");

function validate81(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data === "string"){
if(!pattern17.test(data)){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
else {
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
validate81.errors = vErrors;
return errors === 0;
}


function validate78(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((key0 === "unusedFenceDays") || (key0 === "auto")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.unusedFenceDays !== undefined && func0.call(data, "unusedFenceDays")){
let data0 = data.unusedFenceDays;
if(!(((typeof data0 == "number") && (!(data0 % 1) && !isNaN(data0))) && (isFinite(data0)))){
const err1 = {instancePath:instancePath+"/unusedFenceDays",params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
if((typeof data0 == "number") && (isFinite(data0))){
if(data0 > 365 || isNaN(data0)){
const err2 = {instancePath:instancePath+"/unusedFenceDays",params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
if(data0 < 1 || isNaN(data0)){
const err3 = {instancePath:instancePath+"/unusedFenceDays",params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
}
}
if(data.auto !== undefined && func0.call(data, "auto")){
let data1 = data.auto;
if(data1 && typeof data1 == "object" && !Array.isArray(data1)){
if((data1.tokensPerWeek === undefined) || (!(func0.call(data1, "tokensPerWeek")))){
const err4 = {instancePath:instancePath+"/auto",params:{missingProperty: "tokensPerWeek"}};
vErrors = joined(vErrors, [err4]);
errors++;
}
for(const key1 of Object.keys(data1)){
if(!(((((key1 === "tokensPerWeek") || (key1 === "actions")) || (key1 === "repos")) || (key1 === "hours")) || (pattern3.test(key1)))){
const err5 = {instancePath:instancePath+"/auto",params:{additionalProperty: key1}};
vErrors = joined(vErrors, [err5]);
errors++;
}
}
if(data1.tokensPerWeek !== undefined && func0.call(data1, "tokensPerWeek")){
if(!(validate79(data1.tokensPerWeek, {instancePath:instancePath+"/auto/tokensPerWeek",parentData:data1,parentDataProperty:"tokensPerWeek",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate79.errors);
errors = vErrors.length;
}
}
if(data1.actions !== undefined && func0.call(data1, "actions")){
let data3 = data1.actions;
if(Array.isArray(data3)){
if(data3.length > 2){
const err6 = {instancePath:instancePath+"/auto/actions",params:{}};
vErrors = joined(vErrors, [err6]);
errors++;
}
if(data3.length < 1){
const err7 = {instancePath:instancePath+"/auto/actions",params:{}};
vErrors = joined(vErrors, [err7]);
errors++;
}
const len0 = data3.length;
for(let i0=0; i0<len0; i0++){
let data4 = data3[i0];
if(typeof data4 !== "string"){
const err8 = {instancePath:instancePath+"/auto/actions/" + i0,params:{}};
vErrors = joined(vErrors, [err8]);
errors++;
}
if(!((data4 === "score") || (data4 === "causes"))){
const err9 = {instancePath:instancePath+"/auto/actions/" + i0,params:{}};
vErrors = joined(vErrors, [err9]);
errors++;
}
}
let i1 = data3.length;
if(i1 > 1){
const indices0 = Object.create(null);
for(;i1--;){
let item0 = data3[i1];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
const err10 = {instancePath:instancePath+"/auto/actions",params:{}};
vErrors = joined(vErrors, [err10]);
errors++;
break;
}
indices0[item0] = i1;
}
}
}
else {
const err11 = {instancePath:instancePath+"/auto/actions",params:{}};
vErrors = joined(vErrors, [err11]);
errors++;
}
}
if(data1.repos !== undefined && func0.call(data1, "repos")){
let data5 = data1.repos;
if(Array.isArray(data5)){
if(data5.length < 1){
const err12 = {instancePath:instancePath+"/auto/repos",params:{}};
vErrors = joined(vErrors, [err12]);
errors++;
}
const len1 = data5.length;
for(let i2=0; i2<len1; i2++){
let data6 = data5[i2];
if(typeof data6 === "string"){
if(!pattern16.test(data6)){
const err13 = {instancePath:instancePath+"/auto/repos/" + i2,params:{}};
vErrors = joined(vErrors, [err13]);
errors++;
}
}
else {
const err14 = {instancePath:instancePath+"/auto/repos/" + i2,params:{}};
vErrors = joined(vErrors, [err14]);
errors++;
}
}
let i3 = data5.length;
if(i3 > 1){
const indices1 = Object.create(null);
for(;i3--;){
let item1 = data5[i3];
if(typeof item1 !== "string"){
continue;
}
if(typeof indices1[item1] == "number"){
const err15 = {instancePath:instancePath+"/auto/repos",params:{}};
vErrors = joined(vErrors, [err15]);
errors++;
break;
}
indices1[item1] = i3;
}
}
}
else {
const err16 = {instancePath:instancePath+"/auto/repos",params:{}};
vErrors = joined(vErrors, [err16]);
errors++;
}
}
if(data1.hours !== undefined && func0.call(data1, "hours")){
if(!(validate81(data1.hours, {instancePath:instancePath+"/auto/hours",parentData:data1,parentDataProperty:"hours",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate81.errors);
errors = vErrors.length;
}
}
}
else {
const err17 = {instancePath:instancePath+"/auto",params:{}};
vErrors = joined(vErrors, [err17]);
errors++;
}
}
}
else {
const err18 = {instancePath,params:{}};
vErrors = joined(vErrors, [err18]);
errors++;
}
validate78.errors = vErrors;
return errors === 0;
}


const pattern19 = new RegExp("[^]", "u");

function validate83(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((key0 === "sample") || (key0 === "scorers")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.sample !== undefined && func0.call(data, "sample")){
let data0 = data.sample;
if(!(((typeof data0 == "number") && (!(data0 % 1) && !isNaN(data0))) && (isFinite(data0)))){
const err1 = {instancePath:instancePath+"/sample",params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
if((typeof data0 == "number") && (isFinite(data0))){
if(data0 > 100 || isNaN(data0)){
const err2 = {instancePath:instancePath+"/sample",params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
if(data0 < 0 || isNaN(data0)){
const err3 = {instancePath:instancePath+"/sample",params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
}
}
if(data.scorers !== undefined && func0.call(data, "scorers")){
let data1 = data.scorers;
if(Array.isArray(data1)){
if(data1.length < 1){
const err4 = {instancePath:instancePath+"/scorers",params:{}};
vErrors = joined(vErrors, [err4]);
errors++;
}
const len0 = data1.length;
for(let i0=0; i0<len0; i0++){
let data2 = data1[i0];
if(typeof data2 === "string"){
if(!pattern19.test(data2)){
const err5 = {instancePath:instancePath+"/scorers/" + i0,params:{}};
vErrors = joined(vErrors, [err5]);
errors++;
}
}
else {
const err6 = {instancePath:instancePath+"/scorers/" + i0,params:{}};
vErrors = joined(vErrors, [err6]);
errors++;
}
}
let i1 = data1.length;
if(i1 > 1){
const indices0 = Object.create(null);
for(;i1--;){
let item0 = data1[i1];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
const err7 = {instancePath:instancePath+"/scorers",params:{}};
vErrors = joined(vErrors, [err7]);
errors++;
break;
}
indices0[item0] = i1;
}
}
}
else {
const err8 = {instancePath:instancePath+"/scorers",params:{}};
vErrors = joined(vErrors, [err8]);
errors++;
}
}
}
else {
const err9 = {instancePath,params:{}};
vErrors = joined(vErrors, [err9]);
errors++;
}
validate83.errors = vErrors;
return errors === 0;
}


const pattern21 = new RegExp("^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$", "u");

function validate86(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!(((typeof data == "number") && (!(data % 1) && !isNaN(data))) && (isFinite(data)))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
if((typeof data == "number") && (isFinite(data))){
if(data > 1000 || isNaN(data)){
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
if(data < 0 || isNaN(data)){
const err2 = {instancePath,params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
validate86.errors = vErrors;
return errors === 0;
}


function validate84(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((((key0 === "suites") || (key0 === "k")) || (key0 === "maxTokens")) || (key0 === "retainTrials")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.suites !== undefined && func0.call(data, "suites")){
let data0 = data.suites;
if(Array.isArray(data0)){
if(data0.length < 1){
const err1 = {instancePath:instancePath+"/suites",params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
const len0 = data0.length;
for(let i0=0; i0<len0; i0++){
let data1 = data0[i0];
if(typeof data1 === "string"){
if(!pattern21.test(data1)){
const err2 = {instancePath:instancePath+"/suites/" + i0,params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
else {
const err3 = {instancePath:instancePath+"/suites/" + i0,params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
}
let i1 = data0.length;
if(i1 > 1){
const indices0 = Object.create(null);
for(;i1--;){
let item0 = data0[i1];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
const err4 = {instancePath:instancePath+"/suites",params:{}};
vErrors = joined(vErrors, [err4]);
errors++;
break;
}
indices0[item0] = i1;
}
}
}
else {
const err5 = {instancePath:instancePath+"/suites",params:{}};
vErrors = joined(vErrors, [err5]);
errors++;
}
}
if(data.k !== undefined && func0.call(data, "k")){
let data2 = data.k;
if(!(((typeof data2 == "number") && (!(data2 % 1) && !isNaN(data2))) && (isFinite(data2)))){
const err6 = {instancePath:instancePath+"/k",params:{}};
vErrors = joined(vErrors, [err6]);
errors++;
}
if((typeof data2 == "number") && (isFinite(data2))){
if(data2 > 99 || isNaN(data2)){
const err7 = {instancePath:instancePath+"/k",params:{}};
vErrors = joined(vErrors, [err7]);
errors++;
}
if(data2 < 1 || isNaN(data2)){
const err8 = {instancePath:instancePath+"/k",params:{}};
vErrors = joined(vErrors, [err8]);
errors++;
}
}
}
if(data.maxTokens !== undefined && func0.call(data, "maxTokens")){
if(!(validate79(data.maxTokens, {instancePath:instancePath+"/maxTokens",parentData:data,parentDataProperty:"maxTokens",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate79.errors);
errors = vErrors.length;
}
}
if(data.retainTrials !== undefined && func0.call(data, "retainTrials")){
if(!(validate86(data.retainTrials, {instancePath:instancePath+"/retainTrials",parentData:data,parentDataProperty:"retainTrials",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate86.errors);
errors = vErrors.length;
}
}
}
else {
const err9 = {instancePath,params:{}};
vErrors = joined(vErrors, [err9]);
errors++;
}
validate84.errors = vErrors;
return errors === 0;
}



function validate88(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data !== "boolean"){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate88.errors = vErrors;
return errors === 0;
}


const pattern22 = new RegExp("^(?!\\/)(?!(?:.*\\/)?\\.{1,2}(?:\\/|$))(?!.*\\/\\/)[^*?\\\\\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]+$", "u");

function validate89(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data === "string"){
if(!pattern22.test(data)){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
else {
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
validate89.errors = vErrors;
return errors === 0;
}



function validate90(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!((data === "full") || (data === "summary"))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate90.errors = vErrors;
return errors === 0;
}



function validate91(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((key0 === "target") || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.target !== undefined && func0.call(data, "target")){
let data0 = data.target;
if(!((data0 === "off") || (data0 === "repo"))){
const err1 = {instancePath:instancePath+"/target",params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
}
else {
const err2 = {instancePath,params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
validate91.errors = vErrors;
return errors === 0;
}



function validate93(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data === "string"){
if(!pattern22.test(data)){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
else {
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
validate93.errors = vErrors;
return errors === 0;
}


function validate92(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(Array.isArray(data)){
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
if(!(validate93(data[i0], {instancePath:instancePath+"/" + i0,parentData:data,parentDataProperty:i0,rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate93.errors);
errors = vErrors.length;
}
}
}
else {
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate92.errors = vErrors;
return errors === 0;
}



function validate97(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(Array.isArray(data)){
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
if(!(validate93(data[i0], {instancePath:instancePath+"/" + i0,parentData:data,parentDataProperty:i0,rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate93.errors);
errors = vErrors.length;
}
}
}
else {
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate97.errors = vErrors;
return errors === 0;
}


function validate96(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((key0 === "allow") || (key0 === "block")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.allow !== undefined && func0.call(data, "allow")){
if(!(validate97(data.allow, {instancePath:instancePath+"/allow",parentData:data,parentDataProperty:"allow",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate97.errors);
errors = vErrors.length;
}
}
if(data.block !== undefined && func0.call(data, "block")){
if(!(validate97(data.block, {instancePath:instancePath+"/block",parentData:data,parentDataProperty:"block",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate97.errors);
errors = vErrors.length;
}
}
}
else {
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
validate96.errors = vErrors;
return errors === 0;
}


function validate95(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((((((key0 === "ciPaths") || (key0 === "hookPaths")) || (key0 === "gatePaths")) || (key0 === "trustPaths")) || (key0 === "providerPaths")) || (key0 === "supplyChainPaths")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.ciPaths !== undefined && func0.call(data, "ciPaths")){
if(!(validate96(data.ciPaths, {instancePath:instancePath+"/ciPaths",parentData:data,parentDataProperty:"ciPaths",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate96.errors);
errors = vErrors.length;
}
}
if(data.hookPaths !== undefined && func0.call(data, "hookPaths")){
if(!(validate96(data.hookPaths, {instancePath:instancePath+"/hookPaths",parentData:data,parentDataProperty:"hookPaths",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate96.errors);
errors = vErrors.length;
}
}
if(data.gatePaths !== undefined && func0.call(data, "gatePaths")){
if(!(validate96(data.gatePaths, {instancePath:instancePath+"/gatePaths",parentData:data,parentDataProperty:"gatePaths",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate96.errors);
errors = vErrors.length;
}
}
if(data.trustPaths !== undefined && func0.call(data, "trustPaths")){
if(!(validate96(data.trustPaths, {instancePath:instancePath+"/trustPaths",parentData:data,parentDataProperty:"trustPaths",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate96.errors);
errors = vErrors.length;
}
}
if(data.providerPaths !== undefined && func0.call(data, "providerPaths")){
if(!(validate96(data.providerPaths, {instancePath:instancePath+"/providerPaths",parentData:data,parentDataProperty:"providerPaths",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate96.errors);
errors = vErrors.length;
}
}
if(data.supplyChainPaths !== undefined && func0.call(data, "supplyChainPaths")){
if(!(validate96(data.supplyChainPaths, {instancePath:instancePath+"/supplyChainPaths",parentData:data,parentDataProperty:"supplyChainPaths",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate96.errors);
errors = vErrors.length;
}
}
}
else {
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
validate95.errors = vErrors;
return errors === 0;
}


const pattern27 = new RegExp("^(?!\\/)(?!.*\\/$)(?!(?:.*\\/)?\\.{1,2}(?:\\/|$))(?!.*\\/\\/)[^\\\\\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]+$", "u");

function validate107(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(Array.isArray(data)){
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
let data0 = data[i0];
if(typeof data0 === "string"){
if(!pattern27.test(data0)){
const err0 = {instancePath:instancePath+"/" + i0,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
else {
const err1 = {instancePath:instancePath+"/" + i0,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
}
else {
const err2 = {instancePath,params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
validate107.errors = vErrors;
return errors === 0;
}



function validate108(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(Array.isArray(data)){
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
let data0 = data[i0];
if(typeof data0 === "string"){
if(!pattern19.test(data0)){
const err0 = {instancePath:instancePath+"/" + i0,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
else {
const err1 = {instancePath:instancePath+"/" + i0,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
}
else {
const err2 = {instancePath,params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
validate108.errors = vErrors;
return errors === 0;
}



function validate110(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(Array.isArray(data)){
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
let data0 = data[i0];
if(typeof data0 === "string"){
if(!pattern19.test(data0)){
const err0 = {instancePath:instancePath+"/" + i0,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
else {
const err1 = {instancePath:instancePath+"/" + i0,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
}
else {
const err2 = {instancePath,params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
validate110.errors = vErrors;
return errors === 0;
}


function validate109(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((key0 === "logins") || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.logins !== undefined && func0.call(data, "logins")){
if(!(validate110(data.logins, {instancePath:instancePath+"/logins",parentData:data,parentDataProperty:"logins",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate110.errors);
errors = vErrors.length;
}
}
}
else {
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
validate109.errors = vErrors;
return errors === 0;
}



function validate112(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data !== "boolean"){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate112.errors = vErrors;
return errors === 0;
}



function validate113(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data !== "boolean"){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate113.errors = vErrors;
return errors === 0;
}



function validate114(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!(((typeof data == "number") && (!(data % 1) && !isNaN(data))) && (isFinite(data)))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
if((typeof data == "number") && (isFinite(data))){
if(data > 365 || isNaN(data)){
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
if(data < 0 || isNaN(data)){
const err2 = {instancePath,params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
validate114.errors = vErrors;
return errors === 0;
}


const schema47 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"signedCommits":{"type":"boolean"},"linearHistory":{"type":"boolean"},"mergeMethods":{"anyOf":[{"enum":[false]},{"type":"array","minItems":1,"items":{"enum":["merge","squash","rebase"]}}]},"requiredChecks":{"anyOf":[{"enum":[false]},{"$ref":"shared8"}]},"upToDate":{"type":"boolean"},"approvals":{"anyOf":[{"enum":[false]},{"type":"integer","minimum":1,"maximum":10}]},"codeOwners":{"enum":[false]},"lastPushApproval":{"enum":[false]},"resolvedThreads":{"type":"boolean"},"requiredReviewers":{"enum":[false]},"commitPattern":{"$ref":"shared9"},"branchPattern":{"$ref":"shared9"},"pathLimits":{"anyOf":[{"enum":[false]},{"type":"object","additionalProperties":false,"minProperties":1,"properties":{"paths":{"$ref":"shared8"},"extensions":{"$ref":"shared8"},"maxPathLength":{"type":"integer","minimum":1,"maximum":32767},"maxFileSize":{"type":"integer","minimum":1,"maximum":1099511627776}}}]}}};

function validate116(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(Array.isArray(data)){
if(data.length < 1){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
let data0 = data[i0];
if(typeof data0 === "string"){
if(!pattern19.test(data0)){
const err1 = {instancePath:instancePath+"/" + i0,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
else {
const err2 = {instancePath:instancePath+"/" + i0,params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
}
else {
const err3 = {instancePath,params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
validate116.errors = vErrors;
return errors === 0;
}


function validate118(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const _errs0 = errors;
let valid0 = false;
const _errs1 = errors;
if(!(data === false)){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
var _valid0 = _errs1 === errors;
valid0 = valid0 || _valid0;
if(!valid0){
const _errs2 = errors;
if(Array.isArray(data)){
if(data.length < 1){
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
let data0 = data[i0];
if(data0 && typeof data0 == "object" && !Array.isArray(data0)){
if((data0.operator === undefined) || (!(func0.call(data0, "operator")))){
const err2 = {instancePath:instancePath+"/" + i0,params:{missingProperty: "operator"}};
vErrors = joined(vErrors, [err2]);
errors++;
}
if((data0.pattern === undefined) || (!(func0.call(data0, "pattern")))){
const err3 = {instancePath:instancePath+"/" + i0,params:{missingProperty: "pattern"}};
vErrors = joined(vErrors, [err3]);
errors++;
}
for(const key0 of Object.keys(data0)){
if(!(((key0 === "operator") || (key0 === "pattern")) || (key0 === "negate"))){
const err4 = {instancePath:instancePath+"/" + i0,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err4]);
errors++;
}
}
if(data0.operator !== undefined && func0.call(data0, "operator")){
let data1 = data0.operator;
if(!((((data1 === "starts_with") || (data1 === "ends_with")) || (data1 === "contains")) || (data1 === "regex"))){
const err5 = {instancePath:instancePath+"/" + i0+"/operator",params:{}};
vErrors = joined(vErrors, [err5]);
errors++;
}
}
if(data0.pattern !== undefined && func0.call(data0, "pattern")){
let data2 = data0.pattern;
if(typeof data2 === "string"){
if(!pattern19.test(data2)){
const err6 = {instancePath:instancePath+"/" + i0+"/pattern",params:{}};
vErrors = joined(vErrors, [err6]);
errors++;
}
}
else {
const err7 = {instancePath:instancePath+"/" + i0+"/pattern",params:{}};
vErrors = joined(vErrors, [err7]);
errors++;
}
}
if(data0.negate !== undefined && func0.call(data0, "negate")){
if(typeof data0.negate !== "boolean"){
const err8 = {instancePath:instancePath+"/" + i0+"/negate",params:{}};
vErrors = joined(vErrors, [err8]);
errors++;
}
}
}
else {
const err9 = {instancePath:instancePath+"/" + i0,params:{}};
vErrors = joined(vErrors, [err9]);
errors++;
}
}
}
else {
const err10 = {instancePath,params:{}};
vErrors = joined(vErrors, [err10]);
errors++;
}
var _valid0 = _errs2 === errors;
valid0 = valid0 || _valid0;
}
if(!valid0){
const err11 = {instancePath,params:{}};
vErrors = joined(vErrors, [err11]);
errors++;
}
else {
errors = _errs0;
if(vErrors !== null){
if(_errs0){
vErrors.length = _errs0;
}
else {
vErrors = null;
}
}
}
validate118.errors = vErrors;
return errors === 0;
}


function validate115(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((func0.call(schema47.properties, key0)) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.signedCommits !== undefined && func0.call(data, "signedCommits")){
if(typeof data.signedCommits !== "boolean"){
const err1 = {instancePath:instancePath+"/signedCommits",params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
if(data.linearHistory !== undefined && func0.call(data, "linearHistory")){
if(typeof data.linearHistory !== "boolean"){
const err2 = {instancePath:instancePath+"/linearHistory",params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
if(data.mergeMethods !== undefined && func0.call(data, "mergeMethods")){
let data2 = data.mergeMethods;
const _errs7 = errors;
let valid1 = false;
const _errs8 = errors;
if(!(data2 === false)){
const err3 = {instancePath:instancePath+"/mergeMethods",params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
var _valid0 = _errs8 === errors;
valid1 = valid1 || _valid0;
if(!valid1){
const _errs9 = errors;
if(Array.isArray(data2)){
if(data2.length < 1){
const err4 = {instancePath:instancePath+"/mergeMethods",params:{}};
vErrors = joined(vErrors, [err4]);
errors++;
}
const len0 = data2.length;
for(let i0=0; i0<len0; i0++){
let data3 = data2[i0];
if(!(((data3 === "merge") || (data3 === "squash")) || (data3 === "rebase"))){
const err5 = {instancePath:instancePath+"/mergeMethods/" + i0,params:{}};
vErrors = joined(vErrors, [err5]);
errors++;
}
}
}
else {
const err6 = {instancePath:instancePath+"/mergeMethods",params:{}};
vErrors = joined(vErrors, [err6]);
errors++;
}
var _valid0 = _errs9 === errors;
valid1 = valid1 || _valid0;
}
if(!valid1){
const err7 = {instancePath:instancePath+"/mergeMethods",params:{}};
vErrors = joined(vErrors, [err7]);
errors++;
}
else {
errors = _errs7;
if(vErrors !== null){
if(_errs7){
vErrors.length = _errs7;
}
else {
vErrors = null;
}
}
}
}
if(data.requiredChecks !== undefined && func0.call(data, "requiredChecks")){
let data4 = data.requiredChecks;
const _errs13 = errors;
let valid4 = false;
const _errs14 = errors;
if(!(data4 === false)){
const err8 = {instancePath:instancePath+"/requiredChecks",params:{}};
vErrors = joined(vErrors, [err8]);
errors++;
}
var _valid1 = _errs14 === errors;
valid4 = valid4 || _valid1;
if(!valid4){
const _errs15 = errors;
if(!(validate116(data4, {instancePath:instancePath+"/requiredChecks",parentData:data,parentDataProperty:"requiredChecks",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate116.errors);
errors = vErrors.length;
}
var _valid1 = _errs15 === errors;
valid4 = valid4 || _valid1;
}
if(!valid4){
const err9 = {instancePath:instancePath+"/requiredChecks",params:{}};
vErrors = joined(vErrors, [err9]);
errors++;
}
else {
errors = _errs13;
if(vErrors !== null){
if(_errs13){
vErrors.length = _errs13;
}
else {
vErrors = null;
}
}
}
}
if(data.upToDate !== undefined && func0.call(data, "upToDate")){
if(typeof data.upToDate !== "boolean"){
const err10 = {instancePath:instancePath+"/upToDate",params:{}};
vErrors = joined(vErrors, [err10]);
errors++;
}
}
if(data.approvals !== undefined && func0.call(data, "approvals")){
let data6 = data.approvals;
const _errs19 = errors;
let valid5 = false;
const _errs20 = errors;
if(!(data6 === false)){
const err11 = {instancePath:instancePath+"/approvals",params:{}};
vErrors = joined(vErrors, [err11]);
errors++;
}
var _valid2 = _errs20 === errors;
valid5 = valid5 || _valid2;
if(!valid5){
const _errs21 = errors;
if(!(((typeof data6 == "number") && (!(data6 % 1) && !isNaN(data6))) && (isFinite(data6)))){
const err12 = {instancePath:instancePath+"/approvals",params:{}};
vErrors = joined(vErrors, [err12]);
errors++;
}
if((typeof data6 == "number") && (isFinite(data6))){
if(data6 > 10 || isNaN(data6)){
const err13 = {instancePath:instancePath+"/approvals",params:{}};
vErrors = joined(vErrors, [err13]);
errors++;
}
if(data6 < 1 || isNaN(data6)){
const err14 = {instancePath:instancePath+"/approvals",params:{}};
vErrors = joined(vErrors, [err14]);
errors++;
}
}
var _valid2 = _errs21 === errors;
valid5 = valid5 || _valid2;
}
if(!valid5){
const err15 = {instancePath:instancePath+"/approvals",params:{}};
vErrors = joined(vErrors, [err15]);
errors++;
}
else {
errors = _errs19;
if(vErrors !== null){
if(_errs19){
vErrors.length = _errs19;
}
else {
vErrors = null;
}
}
}
}
if(data.codeOwners !== undefined && func0.call(data, "codeOwners")){
if(!(data.codeOwners === false)){
const err16 = {instancePath:instancePath+"/codeOwners",params:{}};
vErrors = joined(vErrors, [err16]);
errors++;
}
}
if(data.lastPushApproval !== undefined && func0.call(data, "lastPushApproval")){
if(!(data.lastPushApproval === false)){
const err17 = {instancePath:instancePath+"/lastPushApproval",params:{}};
vErrors = joined(vErrors, [err17]);
errors++;
}
}
if(data.resolvedThreads !== undefined && func0.call(data, "resolvedThreads")){
if(typeof data.resolvedThreads !== "boolean"){
const err18 = {instancePath:instancePath+"/resolvedThreads",params:{}};
vErrors = joined(vErrors, [err18]);
errors++;
}
}
if(data.requiredReviewers !== undefined && func0.call(data, "requiredReviewers")){
if(!(data.requiredReviewers === false)){
const err19 = {instancePath:instancePath+"/requiredReviewers",params:{}};
vErrors = joined(vErrors, [err19]);
errors++;
}
}
if(data.commitPattern !== undefined && func0.call(data, "commitPattern")){
if(!(validate118(data.commitPattern, {instancePath:instancePath+"/commitPattern",parentData:data,parentDataProperty:"commitPattern",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate118.errors);
errors = vErrors.length;
}
}
if(data.branchPattern !== undefined && func0.call(data, "branchPattern")){
if(!(validate118(data.branchPattern, {instancePath:instancePath+"/branchPattern",parentData:data,parentDataProperty:"branchPattern",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate118.errors);
errors = vErrors.length;
}
}
if(data.pathLimits !== undefined && func0.call(data, "pathLimits")){
let data13 = data.pathLimits;
const _errs31 = errors;
let valid6 = false;
const _errs32 = errors;
if(!(data13 === false)){
const err20 = {instancePath:instancePath+"/pathLimits",params:{}};
vErrors = joined(vErrors, [err20]);
errors++;
}
var _valid3 = _errs32 === errors;
valid6 = valid6 || _valid3;
if(!valid6){
const _errs33 = errors;
if(data13 && typeof data13 == "object" && !Array.isArray(data13)){
if(Object.keys(data13).length < 1){
const err21 = {instancePath:instancePath+"/pathLimits",params:{}};
vErrors = joined(vErrors, [err21]);
errors++;
}
for(const key1 of Object.keys(data13)){
if(!((((key1 === "paths") || (key1 === "extensions")) || (key1 === "maxPathLength")) || (key1 === "maxFileSize"))){
const err22 = {instancePath:instancePath+"/pathLimits",params:{additionalProperty: key1}};
vErrors = joined(vErrors, [err22]);
errors++;
}
}
if(data13.paths !== undefined && func0.call(data13, "paths")){
if(!(validate116(data13.paths, {instancePath:instancePath+"/pathLimits/paths",parentData:data13,parentDataProperty:"paths",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate116.errors);
errors = vErrors.length;
}
}
if(data13.extensions !== undefined && func0.call(data13, "extensions")){
if(!(validate116(data13.extensions, {instancePath:instancePath+"/pathLimits/extensions",parentData:data13,parentDataProperty:"extensions",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate116.errors);
errors = vErrors.length;
}
}
if(data13.maxPathLength !== undefined && func0.call(data13, "maxPathLength")){
let data16 = data13.maxPathLength;
if(!(((typeof data16 == "number") && (!(data16 % 1) && !isNaN(data16))) && (isFinite(data16)))){
const err23 = {instancePath:instancePath+"/pathLimits/maxPathLength",params:{}};
vErrors = joined(vErrors, [err23]);
errors++;
}
if((typeof data16 == "number") && (isFinite(data16))){
if(data16 > 32767 || isNaN(data16)){
const err24 = {instancePath:instancePath+"/pathLimits/maxPathLength",params:{}};
vErrors = joined(vErrors, [err24]);
errors++;
}
if(data16 < 1 || isNaN(data16)){
const err25 = {instancePath:instancePath+"/pathLimits/maxPathLength",params:{}};
vErrors = joined(vErrors, [err25]);
errors++;
}
}
}
if(data13.maxFileSize !== undefined && func0.call(data13, "maxFileSize")){
let data17 = data13.maxFileSize;
if(!(((typeof data17 == "number") && (!(data17 % 1) && !isNaN(data17))) && (isFinite(data17)))){
const err26 = {instancePath:instancePath+"/pathLimits/maxFileSize",params:{}};
vErrors = joined(vErrors, [err26]);
errors++;
}
if((typeof data17 == "number") && (isFinite(data17))){
if(data17 > 1099511627776 || isNaN(data17)){
const err27 = {instancePath:instancePath+"/pathLimits/maxFileSize",params:{}};
vErrors = joined(vErrors, [err27]);
errors++;
}
if(data17 < 1 || isNaN(data17)){
const err28 = {instancePath:instancePath+"/pathLimits/maxFileSize",params:{}};
vErrors = joined(vErrors, [err28]);
errors++;
}
}
}
}
else {
const err29 = {instancePath:instancePath+"/pathLimits",params:{}};
vErrors = joined(vErrors, [err29]);
errors++;
}
var _valid3 = _errs33 === errors;
valid6 = valid6 || _valid3;
}
if(!valid6){
const err30 = {instancePath:instancePath+"/pathLimits",params:{}};
vErrors = joined(vErrors, [err30]);
errors++;
}
else {
errors = _errs31;
if(vErrors !== null){
if(_errs31){
vErrors.length = _errs31;
}
else {
vErrors = null;
}
}
}
}
}
else {
const err31 = {instancePath,params:{}};
vErrors = joined(vErrors, [err31]);
errors++;
}
validate115.errors = vErrors;
return errors === 0;
}


const schema50 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"gates":{"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"low":{"$ref":"shared10"},"medium":{"$ref":"shared10"},"high":{"$ref":"shared10"},"critical":{"$ref":"shared10"}}},"followUps":{"type":"integer","minimum":0,"maximum":10},"recheckShare":{"type":"number","minimum":0,"maximum":1},"growth":{"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"percent":{"$ref":"shared3"},"lines":{"type":"integer","minimum":0,"maximum":10000}}},"points":{},"default":{"enum":["builtin/implement-review","builtin/implement","builtin/refine","builtin/shape"]},"select":{},"triggers":{},"batch":{"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"enabled":{"type":"boolean"},"flow":{},"issues":{"type":"integer","minimum":2,"maximum":20},"softFiles":{"$ref":"shared11"},"hardFiles":{"$ref":"shared11"}}}}};

function validate124(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((((((key0 === "review") || (key0 === "fixRounds")) || (key0 === "recheck")) || (key0 === "spec")) || (key0 === "securityReview")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.review !== undefined && func0.call(data, "review")){
let data0 = data.review;
if(!(((typeof data0 == "number") && (!(data0 % 1) && !isNaN(data0))) && (isFinite(data0)))){
const err1 = {instancePath:instancePath+"/review",params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
if((typeof data0 == "number") && (isFinite(data0))){
if(data0 > 1 || isNaN(data0)){
const err2 = {instancePath:instancePath+"/review",params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
if(data0 < 0 || isNaN(data0)){
const err3 = {instancePath:instancePath+"/review",params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
}
}
if(data.fixRounds !== undefined && func0.call(data, "fixRounds")){
let data1 = data.fixRounds;
if(!(((typeof data1 == "number") && (!(data1 % 1) && !isNaN(data1))) && (isFinite(data1)))){
const err4 = {instancePath:instancePath+"/fixRounds",params:{}};
vErrors = joined(vErrors, [err4]);
errors++;
}
if((typeof data1 == "number") && (isFinite(data1))){
if(data1 > 5 || isNaN(data1)){
const err5 = {instancePath:instancePath+"/fixRounds",params:{}};
vErrors = joined(vErrors, [err5]);
errors++;
}
if(data1 < 0 || isNaN(data1)){
const err6 = {instancePath:instancePath+"/fixRounds",params:{}};
vErrors = joined(vErrors, [err6]);
errors++;
}
}
}
if(data.recheck !== undefined && func0.call(data, "recheck")){
let data2 = data.recheck;
if(!(((data2 === "never") || (data2 === "blocking")) || (data2 === "always"))){
const err7 = {instancePath:instancePath+"/recheck",params:{}};
vErrors = joined(vErrors, [err7]);
errors++;
}
}
if(data.spec !== undefined && func0.call(data, "spec")){
if(typeof data.spec !== "boolean"){
const err8 = {instancePath:instancePath+"/spec",params:{}};
vErrors = joined(vErrors, [err8]);
errors++;
}
}
if(data.securityReview !== undefined && func0.call(data, "securityReview")){
if(typeof data.securityReview !== "boolean"){
const err9 = {instancePath:instancePath+"/securityReview",params:{}};
vErrors = joined(vErrors, [err9]);
errors++;
}
}
}
else {
const err10 = {instancePath,params:{}};
vErrors = joined(vErrors, [err10]);
errors++;
}
validate124.errors = vErrors;
return errors === 0;
}


function validate130(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!(((typeof data == "number") && (!(data % 1) && !isNaN(data))) && (isFinite(data)))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
if((typeof data == "number") && (isFinite(data))){
if(data > 1000 || isNaN(data)){
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
if(data < 1 || isNaN(data)){
const err2 = {instancePath,params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
validate130.errors = vErrors;
return errors === 0;
}


function validate123(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((func0.call(schema50.properties, key0)) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.gates !== undefined && func0.call(data, "gates")){
let data0 = data.gates;
if(data0 && typeof data0 == "object" && !Array.isArray(data0)){
for(const key1 of Object.keys(data0)){
if(!(((((key1 === "low") || (key1 === "medium")) || (key1 === "high")) || (key1 === "critical")) || (pattern3.test(key1)))){
const err1 = {instancePath:instancePath+"/gates",params:{additionalProperty: key1}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
if(data0.low !== undefined && func0.call(data0, "low")){
if(!(validate124(data0.low, {instancePath:instancePath+"/gates/low",parentData:data0,parentDataProperty:"low",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate124.errors);
errors = vErrors.length;
}
}
if(data0.medium !== undefined && func0.call(data0, "medium")){
if(!(validate124(data0.medium, {instancePath:instancePath+"/gates/medium",parentData:data0,parentDataProperty:"medium",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate124.errors);
errors = vErrors.length;
}
}
if(data0.high !== undefined && func0.call(data0, "high")){
if(!(validate124(data0.high, {instancePath:instancePath+"/gates/high",parentData:data0,parentDataProperty:"high",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate124.errors);
errors = vErrors.length;
}
}
if(data0.critical !== undefined && func0.call(data0, "critical")){
if(!(validate124(data0.critical, {instancePath:instancePath+"/gates/critical",parentData:data0,parentDataProperty:"critical",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate124.errors);
errors = vErrors.length;
}
}
}
else {
const err2 = {instancePath:instancePath+"/gates",params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
if(data.followUps !== undefined && func0.call(data, "followUps")){
let data5 = data.followUps;
if(!(((typeof data5 == "number") && (!(data5 % 1) && !isNaN(data5))) && (isFinite(data5)))){
const err3 = {instancePath:instancePath+"/followUps",params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
if((typeof data5 == "number") && (isFinite(data5))){
if(data5 > 10 || isNaN(data5)){
const err4 = {instancePath:instancePath+"/followUps",params:{}};
vErrors = joined(vErrors, [err4]);
errors++;
}
if(data5 < 0 || isNaN(data5)){
const err5 = {instancePath:instancePath+"/followUps",params:{}};
vErrors = joined(vErrors, [err5]);
errors++;
}
}
}
if(data.recheckShare !== undefined && func0.call(data, "recheckShare")){
let data6 = data.recheckShare;
if((typeof data6 == "number") && (isFinite(data6))){
if(data6 > 1 || isNaN(data6)){
const err6 = {instancePath:instancePath+"/recheckShare",params:{}};
vErrors = joined(vErrors, [err6]);
errors++;
}
if(data6 < 0 || isNaN(data6)){
const err7 = {instancePath:instancePath+"/recheckShare",params:{}};
vErrors = joined(vErrors, [err7]);
errors++;
}
}
else {
const err8 = {instancePath:instancePath+"/recheckShare",params:{}};
vErrors = joined(vErrors, [err8]);
errors++;
}
}
if(data.growth !== undefined && func0.call(data, "growth")){
let data7 = data.growth;
if(data7 && typeof data7 == "object" && !Array.isArray(data7)){
for(const key2 of Object.keys(data7)){
if(!(((key2 === "percent") || (key2 === "lines")) || (pattern3.test(key2)))){
const err9 = {instancePath:instancePath+"/growth",params:{additionalProperty: key2}};
vErrors = joined(vErrors, [err9]);
errors++;
}
}
if(data7.percent !== undefined && func0.call(data7, "percent")){
if(!(validate86(data7.percent, {instancePath:instancePath+"/growth/percent",parentData:data7,parentDataProperty:"percent",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate86.errors);
errors = vErrors.length;
}
}
if(data7.lines !== undefined && func0.call(data7, "lines")){
let data9 = data7.lines;
if(!(((typeof data9 == "number") && (!(data9 % 1) && !isNaN(data9))) && (isFinite(data9)))){
const err10 = {instancePath:instancePath+"/growth/lines",params:{}};
vErrors = joined(vErrors, [err10]);
errors++;
}
if((typeof data9 == "number") && (isFinite(data9))){
if(data9 > 10000 || isNaN(data9)){
const err11 = {instancePath:instancePath+"/growth/lines",params:{}};
vErrors = joined(vErrors, [err11]);
errors++;
}
if(data9 < 0 || isNaN(data9)){
const err12 = {instancePath:instancePath+"/growth/lines",params:{}};
vErrors = joined(vErrors, [err12]);
errors++;
}
}
}
}
else {
const err13 = {instancePath:instancePath+"/growth",params:{}};
vErrors = joined(vErrors, [err13]);
errors++;
}
}
if(data.default !== undefined && func0.call(data, "default")){
let data10 = data.default;
if(!((((data10 === "builtin/implement-review") || (data10 === "builtin/implement")) || (data10 === "builtin/refine")) || (data10 === "builtin/shape"))){
const err14 = {instancePath:instancePath+"/default",params:{}};
vErrors = joined(vErrors, [err14]);
errors++;
}
}
if(data.batch !== undefined && func0.call(data, "batch")){
let data11 = data.batch;
if(data11 && typeof data11 == "object" && !Array.isArray(data11)){
for(const key3 of Object.keys(data11)){
if(!((((((key3 === "enabled") || (key3 === "flow")) || (key3 === "issues")) || (key3 === "softFiles")) || (key3 === "hardFiles")) || (pattern3.test(key3)))){
const err15 = {instancePath:instancePath+"/batch",params:{additionalProperty: key3}};
vErrors = joined(vErrors, [err15]);
errors++;
}
}
if(data11.enabled !== undefined && func0.call(data11, "enabled")){
if(typeof data11.enabled !== "boolean"){
const err16 = {instancePath:instancePath+"/batch/enabled",params:{}};
vErrors = joined(vErrors, [err16]);
errors++;
}
}
if(data11.issues !== undefined && func0.call(data11, "issues")){
let data13 = data11.issues;
if(!(((typeof data13 == "number") && (!(data13 % 1) && !isNaN(data13))) && (isFinite(data13)))){
const err17 = {instancePath:instancePath+"/batch/issues",params:{}};
vErrors = joined(vErrors, [err17]);
errors++;
}
if((typeof data13 == "number") && (isFinite(data13))){
if(data13 > 20 || isNaN(data13)){
const err18 = {instancePath:instancePath+"/batch/issues",params:{}};
vErrors = joined(vErrors, [err18]);
errors++;
}
if(data13 < 2 || isNaN(data13)){
const err19 = {instancePath:instancePath+"/batch/issues",params:{}};
vErrors = joined(vErrors, [err19]);
errors++;
}
}
}
if(data11.softFiles !== undefined && func0.call(data11, "softFiles")){
if(!(validate130(data11.softFiles, {instancePath:instancePath+"/batch/softFiles",parentData:data11,parentDataProperty:"softFiles",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate130.errors);
errors = vErrors.length;
}
}
if(data11.hardFiles !== undefined && func0.call(data11, "hardFiles")){
if(!(validate130(data11.hardFiles, {instancePath:instancePath+"/batch/hardFiles",parentData:data11,parentDataProperty:"hardFiles",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate130.errors);
errors = vErrors.length;
}
}
}
else {
const err20 = {instancePath:instancePath+"/batch",params:{}};
vErrors = joined(vErrors, [err20]);
errors++;
}
}
}
else {
const err21 = {instancePath,params:{}};
vErrors = joined(vErrors, [err21]);
errors++;
}
validate123.errors = vErrors;
return errors === 0;
}



function validate133(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((key0 === "minutes") || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.minutes !== undefined && func0.call(data, "minutes")){
let data0 = data.minutes;
if(!(((typeof data0 == "number") && (!(data0 % 1) && !isNaN(data0))) && (isFinite(data0)))){
const err1 = {instancePath:instancePath+"/minutes",params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
if((typeof data0 == "number") && (isFinite(data0))){
if(data0 > 1440 || isNaN(data0)){
const err2 = {instancePath:instancePath+"/minutes",params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
if(data0 < 1 || isNaN(data0)){
const err3 = {instancePath:instancePath+"/minutes",params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
}
}
}
else {
const err4 = {instancePath,params:{}};
vErrors = joined(vErrors, [err4]);
errors++;
}
validate133.errors = vErrors;
return errors === 0;
}


const pattern42 = new RegExp("^(?:[A-Za-z0-9][A-Za-z0-9_-]{0,99}|(?!.*\\.[Gg][Ii][Tt](?:#|$))[A-Za-z0-9_][A-Za-z0-9._-]*(?:\\/(?!\\.\\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,2})$", "u");

function validate135(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!(((((((data === "github") || (data === "linear")) || (data === "jira")) || (data === "gitlab")) || (data === "gitea")) || (data === "forgejo")) || (data === "azure"))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate135.errors = vErrors;
return errors === 0;
}


function validate134(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((((key0 === "repository") || (key0 === "issues")) || (key0 === "issueMap")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.repository !== undefined && func0.call(data, "repository")){
let data0 = data.repository;
if(!(((((data0 === "github") || (data0 === "gitlab")) || (data0 === "gitea")) || (data0 === "forgejo")) || (data0 === "azure"))){
const err1 = {instancePath:instancePath+"/repository",params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
if(data.issues !== undefined && func0.call(data, "issues")){
if(!(validate135(data.issues, {instancePath:instancePath+"/issues",parentData:data,parentDataProperty:"issues",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate135.errors);
errors = vErrors.length;
}
}
if(data.issueMap !== undefined && func0.call(data, "issueMap")){
let data2 = data.issueMap;
if(data2 && typeof data2 == "object" && !Array.isArray(data2)){
for(const key1 of Object.keys(data2)){
if(!((pattern3.test(key1)) || (pattern42.test(key1)))){
const err2 = {instancePath:instancePath+"/issueMap",params:{additionalProperty: key1}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
for(const key3 of Object.keys(data2)){
if(pattern42.test(key3)){
let data3 = data2[key3];
if(data3 && typeof data3 == "object" && !Array.isArray(data3)){
if((data3.issues === undefined) || (!(func0.call(data3, "issues")))){
const err3 = {instancePath:instancePath+"/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),params:{missingProperty: "issues"}};
vErrors = joined(vErrors, [err3]);
errors++;
}
if((data3.repo === undefined) || (!(func0.call(data3, "repo")))){
const err4 = {instancePath:instancePath+"/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),params:{missingProperty: "repo"}};
vErrors = joined(vErrors, [err4]);
errors++;
}
for(const key4 of Object.keys(data3)){
if(!(((key4 === "issues") || (key4 === "repo")) || (pattern3.test(key4)))){
const err5 = {instancePath:instancePath+"/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),params:{additionalProperty: key4}};
vErrors = joined(vErrors, [err5]);
errors++;
}
}
if(data3.issues !== undefined && func0.call(data3, "issues")){
if(!(validate135(data3.issues, {instancePath:instancePath+"/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/issues",parentData:data3,parentDataProperty:"issues",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate135.errors);
errors = vErrors.length;
}
}
if(data3.repo !== undefined && func0.call(data3, "repo")){
let data5 = data3.repo;
if(typeof data5 === "string"){
if(!pattern16.test(data5)){
const err6 = {instancePath:instancePath+"/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/repo",params:{}};
vErrors = joined(vErrors, [err6]);
errors++;
}
}
else {
const err7 = {instancePath:instancePath+"/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/repo",params:{}};
vErrors = joined(vErrors, [err7]);
errors++;
}
}
}
else {
const err8 = {instancePath:instancePath+"/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),params:{}};
vErrors = joined(vErrors, [err8]);
errors++;
}
}
}
}
else {
const err9 = {instancePath:instancePath+"/issueMap",params:{}};
vErrors = joined(vErrors, [err9]);
errors++;
}
}
}
else {
const err10 = {instancePath,params:{}};
vErrors = joined(vErrors, [err10]);
errors++;
}
validate134.errors = vErrors;
return errors === 0;
}



function validate138(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((key0 === "enabled") || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.enabled !== undefined && func0.call(data, "enabled")){
if(typeof data.enabled !== "boolean"){
const err1 = {instancePath:instancePath+"/enabled",params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
}
else {
const err2 = {instancePath,params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
validate138.errors = vErrors;
return errors === 0;
}


const pattern51 = new RegExp("^(?!(?:con|nul|aux|prn|com[1-9]|lpt[1-9])\\/)[a-z][a-z0-9-]{0,62}[a-z0-9]\\/(?:[a-z][a-z0-9-]{0,62}[a-z0-9]|[a-z])$", "u");
const pattern49 = new RegExp("^\\/", "u");

function validate140(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(Array.isArray(data)){
if(data.length < 1){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
const len0 = data.length;
if(len0 > 0){
let data0 = data[0];
if(typeof data0 === "string"){
if(!pattern49.test(data0)){
const err1 = {instancePath:instancePath+"/0",params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
else {
const err2 = {instancePath:instancePath+"/0",params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
const len1 = data.length;
var valid1 = len1 <= 1;
if(!valid1){
for(let i0=1; i0<len1; i0++){
let data1 = data[i0];
const _errs3 = errors;
if(typeof data1 === "string"){
if(!pattern19.test(data1)){
const err3 = {instancePath:instancePath+"/" + i0,params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
}
else {
const err4 = {instancePath:instancePath+"/" + i0,params:{}};
vErrors = joined(vErrors, [err4]);
errors++;
}
}
}
}
else {
const err5 = {instancePath,params:{}};
vErrors = joined(vErrors, [err5]);
errors++;
}
validate140.errors = vErrors;
return errors === 0;
}


function validate139(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((((key0 === "ntfy") || (key0 === "heartbeat")) || (key0 === "command")) || (key0 === "providers")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.command !== undefined && func0.call(data, "command")){
if(!(validate140(data.command, {instancePath:instancePath+"/command",parentData:data,parentDataProperty:"command",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate140.errors);
errors = vErrors.length;
}
}
if(data.providers !== undefined && func0.call(data, "providers")){
let data1 = data.providers;
if(Array.isArray(data1)){
const len0 = data1.length;
for(let i0=0; i0<len0; i0++){
let data2 = data1[i0];
if(typeof data2 === "string"){
if(!pattern51.test(data2)){
const err1 = {instancePath:instancePath+"/providers/" + i0,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
else {
const err2 = {instancePath:instancePath+"/providers/" + i0,params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
let i1 = data1.length;
if(i1 > 1){
const indices0 = Object.create(null);
for(;i1--;){
let item0 = data1[i1];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
const err3 = {instancePath:instancePath+"/providers",params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
break;
}
indices0[item0] = i1;
}
}
}
else {
const err4 = {instancePath:instancePath+"/providers",params:{}};
vErrors = joined(vErrors, [err4]);
errors++;
}
}
}
else {
const err5 = {instancePath,params:{}};
vErrors = joined(vErrors, [err5]);
errors++;
}
validate139.errors = vErrors;
return errors === 0;
}



function validate144(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data === "string"){
if(!pattern51.test(data)){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
else {
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
validate144.errors = vErrors;
return errors === 0;
}


function validate143(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const _errs0 = errors;
let valid0 = false;
const _errs1 = errors;
if(!(data === "signed-in")){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
var _valid0 = _errs1 === errors;
valid0 = valid0 || _valid0;
if(!valid0){
const _errs2 = errors;
if(!(validate144(data, {instancePath,parentData,parentDataProperty,rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate144.errors);
errors = vErrors.length;
}
var _valid0 = _errs2 === errors;
valid0 = valid0 || _valid0;
}
if(!valid0){
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
else {
errors = _errs0;
if(vErrors !== null){
if(_errs0){
vErrors.length = _errs0;
}
else {
vErrors = null;
}
}
}
validate143.errors = vErrors;
return errors === 0;
}


function validate142(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((((((key0 === "claude") || (key0 === "codex")) || (key0 === "antigravity")) || (key0 === "opencode")) || (key0 === "copilot")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.claude !== undefined && func0.call(data, "claude")){
if(!(validate143(data.claude, {instancePath:instancePath+"/claude",parentData:data,parentDataProperty:"claude",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate143.errors);
errors = vErrors.length;
}
}
if(data.codex !== undefined && func0.call(data, "codex")){
if(!(validate143(data.codex, {instancePath:instancePath+"/codex",parentData:data,parentDataProperty:"codex",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate143.errors);
errors = vErrors.length;
}
}
if(data.antigravity !== undefined && func0.call(data, "antigravity")){
if(!(validate143(data.antigravity, {instancePath:instancePath+"/antigravity",parentData:data,parentDataProperty:"antigravity",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate143.errors);
errors = vErrors.length;
}
}
if(data.opencode !== undefined && func0.call(data, "opencode")){
if(!(validate143(data.opencode, {instancePath:instancePath+"/opencode",parentData:data,parentDataProperty:"opencode",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate143.errors);
errors = vErrors.length;
}
}
if(data.copilot !== undefined && func0.call(data, "copilot")){
if(!(validate143(data.copilot, {instancePath:instancePath+"/copilot",parentData:data,parentDataProperty:"copilot",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate143.errors);
errors = vErrors.length;
}
}
}
else {
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
validate142.errors = vErrors;
return errors === 0;
}



function validate153(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if((typeof data == "number") && (isFinite(data))){
if(data > 100 || isNaN(data)){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
if(data < 1 || isNaN(data)){
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
else {
const err2 = {instancePath,params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
validate153.errors = vErrors;
return errors === 0;
}


function validate152(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((key0 === "fiveHour") || (key0 === "weekly")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.fiveHour !== undefined && func0.call(data, "fiveHour")){
if(!(validate153(data.fiveHour, {instancePath:instancePath+"/fiveHour",parentData:data,parentDataProperty:"fiveHour",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
errors = vErrors.length;
}
}
if(data.weekly !== undefined && func0.call(data, "weekly")){
if(!(validate153(data.weekly, {instancePath:instancePath+"/weekly",parentData:data,parentDataProperty:"weekly",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
errors = vErrors.length;
}
}
}
else {
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
validate152.errors = vErrors;
return errors === 0;
}


function validate151(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((key0 === "lines") || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.lines !== undefined && func0.call(data, "lines")){
let data0 = data.lines;
if(data0 && typeof data0 == "object" && !Array.isArray(data0)){
for(const key1 of Object.keys(data0)){
if(!((((((key1 === "claude") || (key1 === "codex")) || (key1 === "antigravity")) || (key1 === "opencode")) || (key1 === "copilot")) || (pattern3.test(key1)))){
const err1 = {instancePath:instancePath+"/lines",params:{additionalProperty: key1}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
if(data0.claude !== undefined && func0.call(data0, "claude")){
if(!(validate152(data0.claude, {instancePath:instancePath+"/lines/claude",parentData:data0,parentDataProperty:"claude",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate152.errors);
errors = vErrors.length;
}
}
if(data0.codex !== undefined && func0.call(data0, "codex")){
if(!(validate152(data0.codex, {instancePath:instancePath+"/lines/codex",parentData:data0,parentDataProperty:"codex",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate152.errors);
errors = vErrors.length;
}
}
if(data0.antigravity !== undefined && func0.call(data0, "antigravity")){
if(!(validate152(data0.antigravity, {instancePath:instancePath+"/lines/antigravity",parentData:data0,parentDataProperty:"antigravity",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate152.errors);
errors = vErrors.length;
}
}
if(data0.opencode !== undefined && func0.call(data0, "opencode")){
if(!(validate152(data0.opencode, {instancePath:instancePath+"/lines/opencode",parentData:data0,parentDataProperty:"opencode",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate152.errors);
errors = vErrors.length;
}
}
if(data0.copilot !== undefined && func0.call(data0, "copilot")){
if(!(validate152(data0.copilot, {instancePath:instancePath+"/lines/copilot",parentData:data0,parentDataProperty:"copilot",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate152.errors);
errors = vErrors.length;
}
}
}
else {
const err2 = {instancePath:instancePath+"/lines",params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
}
else {
const err3 = {instancePath,params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
validate151.errors = vErrors;
return errors === 0;
}



function validate161(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!((((data === "claude") || (data === "codex")) || (data === "antigravity")) || (data === "copilot"))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate161.errors = vErrors;
return errors === 0;
}



function validate162(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!(((((data === "default") || (data === "acceptEdits")) || (data === "auto")) || (data === "dontAsk")) || (data === "bypassPermissions"))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate162.errors = vErrors;
return errors === 0;
}


const pattern60 = new RegExp("^Iv[0-9A-Za-z.]{2,64}$", "u");

function validate164(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const _errs0 = errors;
let valid0 = false;
const _errs1 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if((data.file === undefined) || (!(func0.call(data, "file")))){
const err0 = {instancePath,params:{missingProperty: "file"}};
vErrors = joined(vErrors, [err0]);
errors++;
}
for(const key0 of Object.keys(data)){
if(!(key0 === "file")){
const err1 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
if(data.file !== undefined && func0.call(data, "file")){
let data0 = data.file;
if(typeof data0 === "string"){
if(!pattern49.test(data0)){
const err2 = {instancePath:instancePath+"/file",params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
else {
const err3 = {instancePath:instancePath+"/file",params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
}
}
else {
const err4 = {instancePath,params:{}};
vErrors = joined(vErrors, [err4]);
errors++;
}
var _valid0 = _errs1 === errors;
valid0 = valid0 || _valid0;
if(!valid0){
const _errs6 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if((data.command === undefined) || (!(func0.call(data, "command")))){
const err5 = {instancePath,params:{missingProperty: "command"}};
vErrors = joined(vErrors, [err5]);
errors++;
}
for(const key1 of Object.keys(data)){
if(!(key1 === "command")){
const err6 = {instancePath,params:{additionalProperty: key1}};
vErrors = joined(vErrors, [err6]);
errors++;
}
}
if(data.command !== undefined && func0.call(data, "command")){
if(!(validate140(data.command, {instancePath:instancePath+"/command",parentData:data,parentDataProperty:"command",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate140.errors);
errors = vErrors.length;
}
}
}
else {
const err7 = {instancePath,params:{}};
vErrors = joined(vErrors, [err7]);
errors++;
}
var _valid0 = _errs6 === errors;
valid0 = valid0 || _valid0;
}
if(!valid0){
const err8 = {instancePath,params:{}};
vErrors = joined(vErrors, [err8]);
errors++;
}
else {
errors = _errs0;
if(vErrors !== null){
if(_errs0){
vErrors.length = _errs0;
}
else {
vErrors = null;
}
}
}
validate164.errors = vErrors;
return errors === 0;
}


function validate163(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((((((key0 === "tokens") || (key0 === "signingKey")) || (key0 === "claudeToken")) || (key0 === "codexToken")) || (key0 === "antigravityToken")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.tokens !== undefined && func0.call(data, "tokens")){
let data0 = data.tokens;
if(data0 && typeof data0 == "object" && !Array.isArray(data0)){
for(const key1 of Object.keys(data0)){
if(!((((((((key1 === "github") || (key1 === "gitlab")) || (key1 === "gitea")) || (key1 === "forgejo")) || (key1 === "azure")) || (key1 === "linear")) || (key1 === "jira")) || (pattern3.test(key1)))){
const err1 = {instancePath:instancePath+"/tokens",params:{additionalProperty: key1}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
if(data0.github !== undefined && func0.call(data0, "github")){
let data1 = data0.github;
const _errs6 = errors;
let valid2 = false;
const _errs7 = errors;
if(!(validate164(data1, {instancePath:instancePath+"/tokens/github",parentData:data0,parentDataProperty:"github",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate164.errors);
errors = vErrors.length;
}
var _valid0 = _errs7 === errors;
valid2 = valid2 || _valid0;
if(!valid2){
const _errs8 = errors;
if(data1 && typeof data1 == "object" && !Array.isArray(data1)){
if((data1.app === undefined) || (!(func0.call(data1, "app")))){
const err2 = {instancePath:instancePath+"/tokens/github",params:{missingProperty: "app"}};
vErrors = joined(vErrors, [err2]);
errors++;
}
for(const key2 of Object.keys(data1)){
if(!(key2 === "app")){
const err3 = {instancePath:instancePath+"/tokens/github",params:{additionalProperty: key2}};
vErrors = joined(vErrors, [err3]);
errors++;
}
}
if(data1.app !== undefined && func0.call(data1, "app")){
let data2 = data1.app;
if(data2 && typeof data2 == "object" && !Array.isArray(data2)){
if((data2.client === undefined) || (!(func0.call(data2, "client")))){
const err4 = {instancePath:instancePath+"/tokens/github/app",params:{missingProperty: "client"}};
vErrors = joined(vErrors, [err4]);
errors++;
}
if((data2.key === undefined) || (!(func0.call(data2, "key")))){
const err5 = {instancePath:instancePath+"/tokens/github/app",params:{missingProperty: "key"}};
vErrors = joined(vErrors, [err5]);
errors++;
}
for(const key3 of Object.keys(data2)){
if(!((key3 === "client") || (key3 === "key"))){
const err6 = {instancePath:instancePath+"/tokens/github/app",params:{additionalProperty: key3}};
vErrors = joined(vErrors, [err6]);
errors++;
}
}
if(data2.client !== undefined && func0.call(data2, "client")){
let data3 = data2.client;
if(typeof data3 === "string"){
if(!pattern60.test(data3)){
const err7 = {instancePath:instancePath+"/tokens/github/app/client",params:{}};
vErrors = joined(vErrors, [err7]);
errors++;
}
}
else {
const err8 = {instancePath:instancePath+"/tokens/github/app/client",params:{}};
vErrors = joined(vErrors, [err8]);
errors++;
}
}
if(data2.key !== undefined && func0.call(data2, "key")){
if(!(validate164(data2.key, {instancePath:instancePath+"/tokens/github/app/key",parentData:data2,parentDataProperty:"key",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate164.errors);
errors = vErrors.length;
}
}
}
else {
const err9 = {instancePath:instancePath+"/tokens/github/app",params:{}};
vErrors = joined(vErrors, [err9]);
errors++;
}
}
}
else {
const err10 = {instancePath:instancePath+"/tokens/github",params:{}};
vErrors = joined(vErrors, [err10]);
errors++;
}
var _valid0 = _errs8 === errors;
valid2 = valid2 || _valid0;
}
if(!valid2){
const err11 = {instancePath:instancePath+"/tokens/github",params:{}};
vErrors = joined(vErrors, [err11]);
errors++;
}
else {
errors = _errs6;
if(vErrors !== null){
if(_errs6){
vErrors.length = _errs6;
}
else {
vErrors = null;
}
}
}
}
if(data0.gitlab !== undefined && func0.call(data0, "gitlab")){
if(!(validate164(data0.gitlab, {instancePath:instancePath+"/tokens/gitlab",parentData:data0,parentDataProperty:"gitlab",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate164.errors);
errors = vErrors.length;
}
}
if(data0.gitea !== undefined && func0.call(data0, "gitea")){
if(!(validate164(data0.gitea, {instancePath:instancePath+"/tokens/gitea",parentData:data0,parentDataProperty:"gitea",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate164.errors);
errors = vErrors.length;
}
}
if(data0.forgejo !== undefined && func0.call(data0, "forgejo")){
if(!(validate164(data0.forgejo, {instancePath:instancePath+"/tokens/forgejo",parentData:data0,parentDataProperty:"forgejo",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate164.errors);
errors = vErrors.length;
}
}
if(data0.azure !== undefined && func0.call(data0, "azure")){
if(!(validate164(data0.azure, {instancePath:instancePath+"/tokens/azure",parentData:data0,parentDataProperty:"azure",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate164.errors);
errors = vErrors.length;
}
}
if(data0.linear !== undefined && func0.call(data0, "linear")){
if(!(validate164(data0.linear, {instancePath:instancePath+"/tokens/linear",parentData:data0,parentDataProperty:"linear",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate164.errors);
errors = vErrors.length;
}
}
if(data0.jira !== undefined && func0.call(data0, "jira")){
if(!(validate164(data0.jira, {instancePath:instancePath+"/tokens/jira",parentData:data0,parentDataProperty:"jira",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate164.errors);
errors = vErrors.length;
}
}
}
else {
const err12 = {instancePath:instancePath+"/tokens",params:{}};
vErrors = joined(vErrors, [err12]);
errors++;
}
}
if(data.signingKey !== undefined && func0.call(data, "signingKey")){
if(!(validate164(data.signingKey, {instancePath:instancePath+"/signingKey",parentData:data,parentDataProperty:"signingKey",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate164.errors);
errors = vErrors.length;
}
}
if(data.claudeToken !== undefined && func0.call(data, "claudeToken")){
if(!(validate164(data.claudeToken, {instancePath:instancePath+"/claudeToken",parentData:data,parentDataProperty:"claudeToken",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate164.errors);
errors = vErrors.length;
}
}
if(data.codexToken !== undefined && func0.call(data, "codexToken")){
if(!(validate164(data.codexToken, {instancePath:instancePath+"/codexToken",parentData:data,parentDataProperty:"codexToken",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate164.errors);
errors = vErrors.length;
}
}
if(data.antigravityToken !== undefined && func0.call(data, "antigravityToken")){
if(!(validate164(data.antigravityToken, {instancePath:instancePath+"/antigravityToken",parentData:data,parentDataProperty:"antigravityToken",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate164.errors);
errors = vErrors.length;
}
}
}
else {
const err13 = {instancePath,params:{}};
vErrors = joined(vErrors, [err13]);
errors++;
}
validate163.errors = vErrors;
return errors === 0;
}



function validate178(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const _errs0 = errors;
let valid0 = false;
const _errs1 = errors;
if(!(((data === "plain") || (data === "terminal")) || (data === "orca"))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
var _valid0 = _errs1 === errors;
valid0 = valid0 || _valid0;
if(!valid0){
const _errs2 = errors;
if(!(validate144(data, {instancePath,parentData,parentDataProperty,rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate144.errors);
errors = vErrors.length;
}
var _valid0 = _errs2 === errors;
valid0 = valid0 || _valid0;
}
if(!valid0){
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
else {
errors = _errs0;
if(vErrors !== null){
if(_errs0){
vErrors.length = _errs0;
}
else {
vErrors = null;
}
}
}
validate178.errors = vErrors;
return errors === 0;
}



function validate180(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!((((data === "none") || (data === "srt")) || (data === "podman")) || (data === "docker"))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate180.errors = vErrors;
return errors === 0;
}


const pattern61 = new RegExp("^(?=.{1,253}$)(?:\\*\\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$", "u");

function validate181(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(Array.isArray(data)){
if(data.length < 1){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
let data0 = data[i0];
if(typeof data0 === "string"){
if(!pattern61.test(data0)){
const err1 = {instancePath:instancePath+"/" + i0,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
else {
const err2 = {instancePath:instancePath+"/" + i0,params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
}
else {
const err3 = {instancePath,params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
validate181.errors = vErrors;
return errors === 0;
}


const pattern62 = new RegExp("^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$", "u");

function validate182(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data === "string"){
if(!pattern62.test(data)){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
else {
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
validate182.errors = vErrors;
return errors === 0;
}



function validate183(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(Array.isArray(data)){
if(data.length < 1){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
let data0 = data[i0];
if(typeof data0 === "string"){
if(!pattern19.test(data0)){
const err1 = {instancePath:instancePath+"/" + i0,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
else {
const err2 = {instancePath:instancePath+"/" + i0,params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
}
else {
const err3 = {instancePath,params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
validate183.errors = vErrors;
return errors === 0;
}



function validate184(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data !== "boolean"){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate184.errors = vErrors;
return errors === 0;
}



function validate185(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!((data === "podman") || (data === "docker"))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate185.errors = vErrors;
return errors === 0;
}



function validate187(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!(((typeof data == "number") && (!(data % 1) && !isNaN(data))) && (isFinite(data)))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
if((typeof data == "number") && (isFinite(data))){
if(data > 168 || isNaN(data)){
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
if(data < 1 || isNaN(data)){
const err2 = {instancePath,params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
validate187.errors = vErrors;
return errors === 0;
}


function validate186(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((((((key0 === "tokens") || (key0 === "outputTokens")) || (key0 === "minutes")) || (key0 === "waits")) || (key0 === "progress")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.tokens !== undefined && func0.call(data, "tokens")){
if(typeof data.tokens !== "boolean"){
const err1 = {instancePath:instancePath+"/tokens",params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
if(data.outputTokens !== undefined && func0.call(data, "outputTokens")){
if(typeof data.outputTokens !== "boolean"){
const err2 = {instancePath:instancePath+"/outputTokens",params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
if(data.minutes !== undefined && func0.call(data, "minutes")){
if(typeof data.minutes !== "boolean"){
const err3 = {instancePath:instancePath+"/minutes",params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
}
if(data.waits !== undefined && func0.call(data, "waits")){
let data3 = data.waits;
const _errs9 = errors;
let valid1 = false;
const _errs10 = errors;
if(false !== data3){
const err4 = {instancePath:instancePath+"/waits",params:{}};
vErrors = joined(vErrors, [err4]);
errors++;
}
var _valid0 = _errs10 === errors;
valid1 = valid1 || _valid0;
if(!valid1){
const _errs11 = errors;
if(!(validate187(data3, {instancePath:instancePath+"/waits",parentData:data,parentDataProperty:"waits",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate187.errors);
errors = vErrors.length;
}
var _valid0 = _errs11 === errors;
valid1 = valid1 || _valid0;
}
if(!valid1){
const err5 = {instancePath:instancePath+"/waits",params:{}};
vErrors = joined(vErrors, [err5]);
errors++;
}
else {
errors = _errs9;
if(vErrors !== null){
if(_errs9){
vErrors.length = _errs9;
}
else {
vErrors = null;
}
}
}
}
if(data.progress !== undefined && func0.call(data, "progress")){
if(typeof data.progress !== "boolean"){
const err6 = {instancePath:instancePath+"/progress",params:{}};
vErrors = joined(vErrors, [err6]);
errors++;
}
}
}
else {
const err7 = {instancePath,params:{}};
vErrors = joined(vErrors, [err7]);
errors++;
}
validate186.errors = vErrors;
return errors === 0;
}



function validate190(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!(((typeof data == "number") && (!(data % 1) && !isNaN(data))) && (isFinite(data)))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
if((typeof data == "number") && (isFinite(data))){
if(data > 128 || isNaN(data)){
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
if(data < 1 || isNaN(data)){
const err2 = {instancePath,params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
validate190.errors = vErrors;
return errors === 0;
}


function validate189(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const _errs0 = errors;
let valid0 = false;
const _errs1 = errors;
if("auto" !== data){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
var _valid0 = _errs1 === errors;
valid0 = valid0 || _valid0;
if(!valid0){
const _errs2 = errors;
if(!(validate190(data, {instancePath,parentData,parentDataProperty,rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate190.errors);
errors = vErrors.length;
}
var _valid0 = _errs2 === errors;
valid0 = valid0 || _valid0;
}
if(!valid0){
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
else {
errors = _errs0;
if(vErrors !== null){
if(_errs0){
vErrors.length = _errs0;
}
else {
vErrors = null;
}
}
}
validate189.errors = vErrors;
return errors === 0;
}



function validate192(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!(((typeof data == "number") && (!(data % 1) && !isNaN(data))) && (isFinite(data)))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
if((typeof data == "number") && (isFinite(data))){
if(data > 1000 || isNaN(data)){
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
if(data < 1 || isNaN(data)){
const err2 = {instancePath,params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
validate192.errors = vErrors;
return errors === 0;
}



function validate193(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!(((typeof data == "number") && (!(data % 1) && !isNaN(data))) && (isFinite(data)))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
if((typeof data == "number") && (isFinite(data))){
if(data > 1000 || isNaN(data)){
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
if(data < 1 || isNaN(data)){
const err2 = {instancePath,params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
validate193.errors = vErrors;
return errors === 0;
}



function validate194(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const _errs0 = errors;
let valid0 = false;
const _errs1 = errors;
if(false !== data){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
var _valid0 = _errs1 === errors;
valid0 = valid0 || _valid0;
if(!valid0){
const _errs2 = errors;
if(!(validate81(data, {instancePath,parentData,parentDataProperty,rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate81.errors);
errors = vErrors.length;
}
var _valid0 = _errs2 === errors;
valid0 = valid0 || _valid0;
}
if(!valid0){
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
else {
errors = _errs0;
if(vErrors !== null){
if(_errs0){
vErrors.length = _errs0;
}
else {
vErrors = null;
}
}
}
validate194.errors = vErrors;
return errors === 0;
}



function validate196(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!(((typeof data == "number") && (!(data % 1) && !isNaN(data))) && (isFinite(data)))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
if((typeof data == "number") && (isFinite(data))){
if(data > 168 || isNaN(data)){
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
if(data < 1 || isNaN(data)){
const err2 = {instancePath,params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
validate196.errors = vErrors;
return errors === 0;
}


const pattern66 = new RegExp("^([01]\\d|2[0-3]):[0-5]\\d$", "u");

function validate197(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((((((key0 === "owners") || (key0 === "repos")) || (key0 === "cleanupTime")) || (key0 === "logLevel")) || (key0 === "logDays")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.cleanupTime !== undefined && func0.call(data, "cleanupTime")){
let data0 = data.cleanupTime;
if(typeof data0 === "string"){
if(!pattern66.test(data0)){
const err1 = {instancePath:instancePath+"/cleanupTime",params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
else {
const err2 = {instancePath:instancePath+"/cleanupTime",params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
if(data.logLevel !== undefined && func0.call(data, "logLevel")){
let data1 = data.logLevel;
if(!(((((data1 === "off") || (data1 === "error")) || (data1 === "warn")) || (data1 === "info")) || (data1 === "debug"))){
const err3 = {instancePath:instancePath+"/logLevel",params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
}
if(data.logDays !== undefined && func0.call(data, "logDays")){
let data2 = data.logDays;
if(!(((typeof data2 == "number") && (!(data2 % 1) && !isNaN(data2))) && (isFinite(data2)))){
const err4 = {instancePath:instancePath+"/logDays",params:{}};
vErrors = joined(vErrors, [err4]);
errors++;
}
if((typeof data2 == "number") && (isFinite(data2))){
if(data2 > 365 || isNaN(data2)){
const err5 = {instancePath:instancePath+"/logDays",params:{}};
vErrors = joined(vErrors, [err5]);
errors++;
}
if(data2 < 7 || isNaN(data2)){
const err6 = {instancePath:instancePath+"/logDays",params:{}};
vErrors = joined(vErrors, [err6]);
errors++;
}
}
}
}
else {
const err7 = {instancePath,params:{}};
vErrors = joined(vErrors, [err7]);
errors++;
}
validate197.errors = vErrors;
return errors === 0;
}



function validate198(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((((key0 === "stalePollMinutes") || (key0 === "failedTaskHours")) || (key0 === "usageNearPoints")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.stalePollMinutes !== undefined && func0.call(data, "stalePollMinutes")){
if(!(validate79(data.stalePollMinutes, {instancePath:instancePath+"/stalePollMinutes",parentData:data,parentDataProperty:"stalePollMinutes",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate79.errors);
errors = vErrors.length;
}
}
if(data.failedTaskHours !== undefined && func0.call(data, "failedTaskHours")){
if(!(validate79(data.failedTaskHours, {instancePath:instancePath+"/failedTaskHours",parentData:data,parentDataProperty:"failedTaskHours",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate79.errors);
errors = vErrors.length;
}
}
if(data.usageNearPoints !== undefined && func0.call(data, "usageNearPoints")){
if(!(validate79(data.usageNearPoints, {instancePath:instancePath+"/usageNearPoints",parentData:data,parentDataProperty:"usageNearPoints",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate79.errors);
errors = vErrors.length;
}
}
}
else {
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
validate198.errors = vErrors;
return errors === 0;
}



function validate202(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!(((data === "high") || (data === "normal")) || (data === "low"))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate202.errors = vErrors;
return errors === 0;
}



function validate203(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((key0 === "maxWorkers") || (key0 === "maxOpenPullRequests")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.maxWorkers !== undefined && func0.call(data, "maxWorkers")){
if(!(validate190(data.maxWorkers, {instancePath:instancePath+"/maxWorkers",parentData:data,parentDataProperty:"maxWorkers",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate190.errors);
errors = vErrors.length;
}
}
if(data.maxOpenPullRequests !== undefined && func0.call(data, "maxOpenPullRequests")){
if(!(validate130(data.maxOpenPullRequests, {instancePath:instancePath+"/maxOpenPullRequests",parentData:data,parentDataProperty:"maxOpenPullRequests",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate130.errors);
errors = vErrors.length;
}
}
}
else {
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
validate203.errors = vErrors;
return errors === 0;
}



function validate207(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const _errs0 = errors;
let valid0 = false;
const _errs1 = errors;
if(!(((data === "plain") || (data === "terminal")) || (data === "orca"))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
var _valid0 = _errs1 === errors;
valid0 = valid0 || _valid0;
if(!valid0){
const _errs2 = errors;
if(!(validate144(data, {instancePath,parentData,parentDataProperty,rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate144.errors);
errors = vErrors.length;
}
var _valid0 = _errs2 === errors;
valid0 = valid0 || _valid0;
}
if(!valid0){
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
else {
errors = _errs0;
if(vErrors !== null){
if(_errs0){
vErrors.length = _errs0;
}
else {
vErrors = null;
}
}
}
validate207.errors = vErrors;
return errors === 0;
}


function validate210(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const _errs0 = errors;
let valid0 = false;
const _errs1 = errors;
if("auto" !== data){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
var _valid0 = _errs1 === errors;
valid0 = valid0 || _valid0;
if(!valid0){
const _errs2 = errors;
if(!(validate190(data, {instancePath,parentData,parentDataProperty,rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate190.errors);
errors = vErrors.length;
}
var _valid0 = _errs2 === errors;
valid0 = valid0 || _valid0;
}
if(!valid0){
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
else {
errors = _errs0;
if(vErrors !== null){
if(_errs0){
vErrors.length = _errs0;
}
else {
vErrors = null;
}
}
}
validate210.errors = vErrors;
return errors === 0;
}


function validate206(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((((((((key0 === "workMode") || (key0 === "priority")) || (key0 === "autonomy")) || (key0 === "session")) || (key0 === "maxWorkers")) || (key0 === "maxOpenPullRequests")) || (key0 === "repos")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.workMode !== undefined && func0.call(data, "workMode")){
let data0 = data.workMode;
if(!((((data0 === "off") || (data0 === "watch")) || (data0 === "fix")) || (data0 === "build"))){
const err1 = {instancePath:instancePath+"/workMode",params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
if(data.priority !== undefined && func0.call(data, "priority")){
let data1 = data.priority;
if(!(((data1 === "high") || (data1 === "normal")) || (data1 === "low"))){
const err2 = {instancePath:instancePath+"/priority",params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
if(data.session !== undefined && func0.call(data, "session")){
if(!(validate207(data.session, {instancePath:instancePath+"/session",parentData:data,parentDataProperty:"session",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate207.errors);
errors = vErrors.length;
}
}
if(data.maxWorkers !== undefined && func0.call(data, "maxWorkers")){
if(!(validate210(data.maxWorkers, {instancePath:instancePath+"/maxWorkers",parentData:data,parentDataProperty:"maxWorkers",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate210.errors);
errors = vErrors.length;
}
}
if(data.maxOpenPullRequests !== undefined && func0.call(data, "maxOpenPullRequests")){
if(!(validate130(data.maxOpenPullRequests, {instancePath:instancePath+"/maxOpenPullRequests",parentData:data,parentDataProperty:"maxOpenPullRequests",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate130.errors);
errors = vErrors.length;
}
}
}
else {
const err3 = {instancePath,params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
validate206.errors = vErrors;
return errors === 0;
}



function validate214(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((((((((key0 === "path") || (key0 === "workMode")) || (key0 === "priority")) || (key0 === "autonomy")) || (key0 === "session")) || (key0 === "maxWorkers")) || (key0 === "maxOpenPullRequests")) || (key0 === "areas")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.workMode !== undefined && func0.call(data, "workMode")){
let data0 = data.workMode;
if(!((((data0 === "off") || (data0 === "watch")) || (data0 === "fix")) || (data0 === "build"))){
const err1 = {instancePath:instancePath+"/workMode",params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
if(data.priority !== undefined && func0.call(data, "priority")){
let data1 = data.priority;
if(!(((data1 === "high") || (data1 === "normal")) || (data1 === "low"))){
const err2 = {instancePath:instancePath+"/priority",params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
if(data.session !== undefined && func0.call(data, "session")){
if(!(validate207(data.session, {instancePath:instancePath+"/session",parentData:data,parentDataProperty:"session",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate207.errors);
errors = vErrors.length;
}
}
if(data.maxWorkers !== undefined && func0.call(data, "maxWorkers")){
if(!(validate210(data.maxWorkers, {instancePath:instancePath+"/maxWorkers",parentData:data,parentDataProperty:"maxWorkers",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate210.errors);
errors = vErrors.length;
}
}
if(data.maxOpenPullRequests !== undefined && func0.call(data, "maxOpenPullRequests")){
if(!(validate130(data.maxOpenPullRequests, {instancePath:instancePath+"/maxOpenPullRequests",parentData:data,parentDataProperty:"maxOpenPullRequests",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate130.errors);
errors = vErrors.length;
}
}
}
else {
const err3 = {instancePath,params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
validate214.errors = vErrors;
return errors === 0;
}



function validate218(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((key0 === "maxWorkers") || (key0 === "maxOpenPullRequests")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.maxWorkers !== undefined && func0.call(data, "maxWorkers")){
if(!(validate210(data.maxWorkers, {instancePath:instancePath+"/maxWorkers",parentData:data,parentDataProperty:"maxWorkers",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate210.errors);
errors = vErrors.length;
}
}
if(data.maxOpenPullRequests !== undefined && func0.call(data, "maxOpenPullRequests")){
if(!(validate130(data.maxOpenPullRequests, {instancePath:instancePath+"/maxOpenPullRequests",parentData:data,parentDataProperty:"maxOpenPullRequests",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate130.errors);
errors = vErrors.length;
}
}
}
else {
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
validate218.errors = vErrors;
return errors === 0;
}


const pattern75 = new RegExp("^(?!\\/)[^\\\\\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]{1,200}$", "u");
const pattern76 = new RegExp("^[^\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]{1,100}$", "u");
const pattern77 = new RegExp("^(?:[a-z][a-z0-9-]{0,62}[a-z0-9]\\/)?[a-z][a-z0-9-]{0,62}[a-z0-9]$", "u");

function validate222(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data === "string"){
if(!pattern77.test(data)){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
else {
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
validate222.errors = vErrors;
return errors === 0;
}

const pattern78 = new RegExp("^[a-z][a-z0-9-]{0,63}$", "u");

function validate224(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data === "string"){
if(!pattern78.test(data)){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
else {
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
validate224.errors = vErrors;
return errors === 0;
}


function validate221(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(Array.isArray(data)){
if(data.length > 50){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
let data0 = data[i0];
if(data0 && typeof data0 == "object" && !Array.isArray(data0)){
if((data0.when === undefined) || (!(func0.call(data0, "when")))){
const err1 = {instancePath:instancePath+"/" + i0,params:{missingProperty: "when"}};
vErrors = joined(vErrors, [err1]);
errors++;
}
if((data0.template === undefined) || (!(func0.call(data0, "template")))){
const err2 = {instancePath:instancePath+"/" + i0,params:{missingProperty: "template"}};
vErrors = joined(vErrors, [err2]);
errors++;
}
for(const key0 of Object.keys(data0)){
if(!((((key0 === "when") || (key0 === "template")) || (key0 === "step")) || (pattern3.test(key0)))){
const err3 = {instancePath:instancePath+"/" + i0,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err3]);
errors++;
}
}
if(data0.when !== undefined && func0.call(data0, "when")){
let data1 = data0.when;
if(data1 && typeof data1 == "object" && !Array.isArray(data1)){
for(const key1 of Object.keys(data1)){
if(!(((((key1 === "risk") || (key1 === "repo")) || (key1 === "paths")) || (key1 === "labels")) || (pattern3.test(key1)))){
const err4 = {instancePath:instancePath+"/" + i0+"/when",params:{additionalProperty: key1}};
vErrors = joined(vErrors, [err4]);
errors++;
}
}
if(data1.risk !== undefined && func0.call(data1, "risk")){
let data2 = data1.risk;
if(Array.isArray(data2)){
if(data2.length > 50){
const err5 = {instancePath:instancePath+"/" + i0+"/when/risk",params:{}};
vErrors = joined(vErrors, [err5]);
errors++;
}
if(data2.length < 1){
const err6 = {instancePath:instancePath+"/" + i0+"/when/risk",params:{}};
vErrors = joined(vErrors, [err6]);
errors++;
}
const len1 = data2.length;
for(let i1=0; i1<len1; i1++){
let data3 = data2[i1];
if(typeof data3 !== "string"){
const err7 = {instancePath:instancePath+"/" + i0+"/when/risk/" + i1,params:{}};
vErrors = joined(vErrors, [err7]);
errors++;
}
if(!((((data3 === "low") || (data3 === "medium")) || (data3 === "high")) || (data3 === "critical"))){
const err8 = {instancePath:instancePath+"/" + i0+"/when/risk/" + i1,params:{}};
vErrors = joined(vErrors, [err8]);
errors++;
}
}
let i2 = data2.length;
if(i2 > 1){
const indices0 = Object.create(null);
for(;i2--;){
let item0 = data2[i2];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
const err9 = {instancePath:instancePath+"/" + i0+"/when/risk",params:{}};
vErrors = joined(vErrors, [err9]);
errors++;
break;
}
indices0[item0] = i2;
}
}
}
else {
const err10 = {instancePath:instancePath+"/" + i0+"/when/risk",params:{}};
vErrors = joined(vErrors, [err10]);
errors++;
}
}
if(data1.repo !== undefined && func0.call(data1, "repo")){
let data4 = data1.repo;
if(Array.isArray(data4)){
if(data4.length > 50){
const err11 = {instancePath:instancePath+"/" + i0+"/when/repo",params:{}};
vErrors = joined(vErrors, [err11]);
errors++;
}
if(data4.length < 1){
const err12 = {instancePath:instancePath+"/" + i0+"/when/repo",params:{}};
vErrors = joined(vErrors, [err12]);
errors++;
}
const len2 = data4.length;
for(let i3=0; i3<len2; i3++){
let data5 = data4[i3];
if(typeof data5 === "string"){
if(!pattern16.test(data5)){
const err13 = {instancePath:instancePath+"/" + i0+"/when/repo/" + i3,params:{}};
vErrors = joined(vErrors, [err13]);
errors++;
}
}
else {
const err14 = {instancePath:instancePath+"/" + i0+"/when/repo/" + i3,params:{}};
vErrors = joined(vErrors, [err14]);
errors++;
}
}
let i4 = data4.length;
if(i4 > 1){
const indices1 = Object.create(null);
for(;i4--;){
let item1 = data4[i4];
if(typeof item1 !== "string"){
continue;
}
if(typeof indices1[item1] == "number"){
const err15 = {instancePath:instancePath+"/" + i0+"/when/repo",params:{}};
vErrors = joined(vErrors, [err15]);
errors++;
break;
}
indices1[item1] = i4;
}
}
}
else {
const err16 = {instancePath:instancePath+"/" + i0+"/when/repo",params:{}};
vErrors = joined(vErrors, [err16]);
errors++;
}
}
if(data1.paths !== undefined && func0.call(data1, "paths")){
let data6 = data1.paths;
if(Array.isArray(data6)){
if(data6.length > 50){
const err17 = {instancePath:instancePath+"/" + i0+"/when/paths",params:{}};
vErrors = joined(vErrors, [err17]);
errors++;
}
if(data6.length < 1){
const err18 = {instancePath:instancePath+"/" + i0+"/when/paths",params:{}};
vErrors = joined(vErrors, [err18]);
errors++;
}
const len3 = data6.length;
for(let i5=0; i5<len3; i5++){
let data7 = data6[i5];
if(typeof data7 === "string"){
if(!pattern75.test(data7)){
const err19 = {instancePath:instancePath+"/" + i0+"/when/paths/" + i5,params:{}};
vErrors = joined(vErrors, [err19]);
errors++;
}
}
else {
const err20 = {instancePath:instancePath+"/" + i0+"/when/paths/" + i5,params:{}};
vErrors = joined(vErrors, [err20]);
errors++;
}
}
let i6 = data6.length;
if(i6 > 1){
const indices2 = Object.create(null);
for(;i6--;){
let item2 = data6[i6];
if(typeof item2 !== "string"){
continue;
}
if(typeof indices2[item2] == "number"){
const err21 = {instancePath:instancePath+"/" + i0+"/when/paths",params:{}};
vErrors = joined(vErrors, [err21]);
errors++;
break;
}
indices2[item2] = i6;
}
}
}
else {
const err22 = {instancePath:instancePath+"/" + i0+"/when/paths",params:{}};
vErrors = joined(vErrors, [err22]);
errors++;
}
}
if(data1.labels !== undefined && func0.call(data1, "labels")){
let data8 = data1.labels;
if(Array.isArray(data8)){
if(data8.length > 50){
const err23 = {instancePath:instancePath+"/" + i0+"/when/labels",params:{}};
vErrors = joined(vErrors, [err23]);
errors++;
}
if(data8.length < 1){
const err24 = {instancePath:instancePath+"/" + i0+"/when/labels",params:{}};
vErrors = joined(vErrors, [err24]);
errors++;
}
const len4 = data8.length;
for(let i7=0; i7<len4; i7++){
let data9 = data8[i7];
if(typeof data9 === "string"){
if(!pattern76.test(data9)){
const err25 = {instancePath:instancePath+"/" + i0+"/when/labels/" + i7,params:{}};
vErrors = joined(vErrors, [err25]);
errors++;
}
}
else {
const err26 = {instancePath:instancePath+"/" + i0+"/when/labels/" + i7,params:{}};
vErrors = joined(vErrors, [err26]);
errors++;
}
}
let i8 = data8.length;
if(i8 > 1){
const indices3 = Object.create(null);
for(;i8--;){
let item3 = data8[i8];
if(typeof item3 !== "string"){
continue;
}
if(typeof indices3[item3] == "number"){
const err27 = {instancePath:instancePath+"/" + i0+"/when/labels",params:{}};
vErrors = joined(vErrors, [err27]);
errors++;
break;
}
indices3[item3] = i8;
}
}
}
else {
const err28 = {instancePath:instancePath+"/" + i0+"/when/labels",params:{}};
vErrors = joined(vErrors, [err28]);
errors++;
}
}
}
else {
const err29 = {instancePath:instancePath+"/" + i0+"/when",params:{}};
vErrors = joined(vErrors, [err29]);
errors++;
}
}
if(data0.template !== undefined && func0.call(data0, "template")){
if(!(validate222(data0.template, {instancePath:instancePath+"/" + i0+"/template",parentData:data0,parentDataProperty:"template",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate222.errors);
errors = vErrors.length;
}
}
if(data0.step !== undefined && func0.call(data0, "step")){
if(!(validate224(data0.step, {instancePath:instancePath+"/" + i0+"/step",parentData:data0,parentDataProperty:"step",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate224.errors);
errors = vErrors.length;
}
}
}
else {
const err30 = {instancePath:instancePath+"/" + i0,params:{}};
vErrors = joined(vErrors, [err30]);
errors++;
}
}
}
else {
const err31 = {instancePath,params:{}};
vErrors = joined(vErrors, [err31]);
errors++;
}
validate221.errors = vErrors;
return errors === 0;
}


const schema96 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"enabled":{"type":"boolean"},"trigger":{"enum":["issue.opened","issue.labeled","issue.unlabeled","issue.assigned","issue.commented","issue.closed","issue.reopened","issue.status-changed","issue.matched","pr.opened","pr.ready","pr.review-requested","pr.reviewed","pr.checks-failed","pr.checks-passed","pr.conflicted","pr.needs-care","pr.merged","pr.closed","release.published","workflow.completed","branch.pushed","branch.red","alert.opened","run.ended","merges","schedule"]},"at":{"type":"string","pattern":"^(?:every (?:[1-46]|8|12|24)h|(?:daily|weekdays|(?:2w )?(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)|1st|2nd|3rd|[4-9]th|1\\dth|20th|21st|22nd|23rd|2[4-8]th) (?:[01]\\d|2[0-3]):[0-5]\\d)$"},"count":{"$ref":"shared25"},"filter":{"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"labels":{"$ref":"shared26"},"authors":{"$ref":"shared26"},"assignees":{"$ref":"shared26"},"statuses":{"$ref":"shared26"},"query":{"$ref":"shared26"},"branches":{"$ref":"shared26"},"reviewers":{"$ref":"shared26"},"states":{"$ref":"shared26"},"workflows":{"$ref":"shared26"},"conclusions":{"$ref":"shared26"},"templates":{"$ref":"shared26"},"outcomes":{"$ref":"shared26"}}},"flow":{"$ref":"shared23"},"step":{"$ref":"shared24"},"activeHours":{"$ref":"shared2"},"timezone":{},"maxRunsPerWindow":{"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"runs":{"$ref":"shared25"},"minutes":{"type":"integer","minimum":1,"maximum":10080}},"required":["runs","minutes"]},"models":{},"precheck":{"type":"array","minItems":1,"maxItems":50,"prefixItems":[{"type":"string","pattern":"^[A-Za-z0-9_][A-Za-z0-9._+-]{0,99}$"}],"items":{"type":"string","pattern":"^[^\\0]{0,1000}$"}},"waitHours":{"type":"integer","minimum":0,"maximum":168}}};
const pattern80 = new RegExp("^(?:every (?:[1-46]|8|12|24)h|(?:daily|weekdays|(?:2w )?(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)|1st|2nd|3rd|[4-9]th|1\\dth|20th|21st|22nd|23rd|2[4-8]th) (?:[01]\\d|2[0-3]):[0-5]\\d)$", "u");
const pattern84 = new RegExp("^[A-Za-z0-9_][A-Za-z0-9._+-]{0,99}$", "u");
const pattern85 = new RegExp("^[^\\0]{0,1000}$", "u");

function validate227(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!(((typeof data == "number") && (!(data % 1) && !isNaN(data))) && (isFinite(data)))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
if((typeof data == "number") && (isFinite(data))){
if(data > 100 || isNaN(data)){
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
if(data < 1 || isNaN(data)){
const err2 = {instancePath,params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
validate227.errors = vErrors;
return errors === 0;
}

const pattern82 = new RegExp("^[^\\s\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}](?:(?:[^\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]|\\u200d){0,253}[^\\s\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}])?$", "u");

function validate229(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(Array.isArray(data)){
if(data.length > 50){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
if(data.length < 1){
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
let data0 = data[i0];
if(typeof data0 === "string"){
if(!pattern82.test(data0)){
const err2 = {instancePath:instancePath+"/" + i0,params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
else {
const err3 = {instancePath:instancePath+"/" + i0,params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
}
let i1 = data.length;
if(i1 > 1){
const indices0 = Object.create(null);
for(;i1--;){
let item0 = data[i1];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
const err4 = {instancePath,params:{}};
vErrors = joined(vErrors, [err4]);
errors++;
break;
}
indices0[item0] = i1;
}
}
}
else {
const err5 = {instancePath,params:{}};
vErrors = joined(vErrors, [err5]);
errors++;
}
validate229.errors = vErrors;
return errors === 0;
}


function validate226(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((func0.call(schema96.properties, key0)) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.enabled !== undefined && func0.call(data, "enabled")){
if(typeof data.enabled !== "boolean"){
const err1 = {instancePath:instancePath+"/enabled",params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
if(data.trigger !== undefined && func0.call(data, "trigger")){
let data1 = data.trigger;
if(!(((((((((((((((((((((((((((data1 === "issue.opened") || (data1 === "issue.labeled")) || (data1 === "issue.unlabeled")) || (data1 === "issue.assigned")) || (data1 === "issue.commented")) || (data1 === "issue.closed")) || (data1 === "issue.reopened")) || (data1 === "issue.status-changed")) || (data1 === "issue.matched")) || (data1 === "pr.opened")) || (data1 === "pr.ready")) || (data1 === "pr.review-requested")) || (data1 === "pr.reviewed")) || (data1 === "pr.checks-failed")) || (data1 === "pr.checks-passed")) || (data1 === "pr.conflicted")) || (data1 === "pr.needs-care")) || (data1 === "pr.merged")) || (data1 === "pr.closed")) || (data1 === "release.published")) || (data1 === "workflow.completed")) || (data1 === "branch.pushed")) || (data1 === "branch.red")) || (data1 === "alert.opened")) || (data1 === "run.ended")) || (data1 === "merges")) || (data1 === "schedule"))){
const err2 = {instancePath:instancePath+"/trigger",params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
if(data.at !== undefined && func0.call(data, "at")){
let data2 = data.at;
if(typeof data2 === "string"){
if(!pattern80.test(data2)){
const err3 = {instancePath:instancePath+"/at",params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
}
else {
const err4 = {instancePath:instancePath+"/at",params:{}};
vErrors = joined(vErrors, [err4]);
errors++;
}
}
if(data.count !== undefined && func0.call(data, "count")){
if(!(validate227(data.count, {instancePath:instancePath+"/count",parentData:data,parentDataProperty:"count",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate227.errors);
errors = vErrors.length;
}
}
if(data.filter !== undefined && func0.call(data, "filter")){
let data4 = data.filter;
if(data4 && typeof data4 == "object" && !Array.isArray(data4)){
for(const key1 of Object.keys(data4)){
if(!((func0.call(schema96.properties.filter.properties, key1)) || (pattern3.test(key1)))){
const err5 = {instancePath:instancePath+"/filter",params:{additionalProperty: key1}};
vErrors = joined(vErrors, [err5]);
errors++;
}
}
if(data4.labels !== undefined && func0.call(data4, "labels")){
if(!(validate229(data4.labels, {instancePath:instancePath+"/filter/labels",parentData:data4,parentDataProperty:"labels",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate229.errors);
errors = vErrors.length;
}
}
if(data4.authors !== undefined && func0.call(data4, "authors")){
if(!(validate229(data4.authors, {instancePath:instancePath+"/filter/authors",parentData:data4,parentDataProperty:"authors",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate229.errors);
errors = vErrors.length;
}
}
if(data4.assignees !== undefined && func0.call(data4, "assignees")){
if(!(validate229(data4.assignees, {instancePath:instancePath+"/filter/assignees",parentData:data4,parentDataProperty:"assignees",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate229.errors);
errors = vErrors.length;
}
}
if(data4.statuses !== undefined && func0.call(data4, "statuses")){
if(!(validate229(data4.statuses, {instancePath:instancePath+"/filter/statuses",parentData:data4,parentDataProperty:"statuses",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate229.errors);
errors = vErrors.length;
}
}
if(data4.query !== undefined && func0.call(data4, "query")){
if(!(validate229(data4.query, {instancePath:instancePath+"/filter/query",parentData:data4,parentDataProperty:"query",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate229.errors);
errors = vErrors.length;
}
}
if(data4.branches !== undefined && func0.call(data4, "branches")){
if(!(validate229(data4.branches, {instancePath:instancePath+"/filter/branches",parentData:data4,parentDataProperty:"branches",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate229.errors);
errors = vErrors.length;
}
}
if(data4.reviewers !== undefined && func0.call(data4, "reviewers")){
if(!(validate229(data4.reviewers, {instancePath:instancePath+"/filter/reviewers",parentData:data4,parentDataProperty:"reviewers",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate229.errors);
errors = vErrors.length;
}
}
if(data4.states !== undefined && func0.call(data4, "states")){
if(!(validate229(data4.states, {instancePath:instancePath+"/filter/states",parentData:data4,parentDataProperty:"states",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate229.errors);
errors = vErrors.length;
}
}
if(data4.workflows !== undefined && func0.call(data4, "workflows")){
if(!(validate229(data4.workflows, {instancePath:instancePath+"/filter/workflows",parentData:data4,parentDataProperty:"workflows",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate229.errors);
errors = vErrors.length;
}
}
if(data4.conclusions !== undefined && func0.call(data4, "conclusions")){
if(!(validate229(data4.conclusions, {instancePath:instancePath+"/filter/conclusions",parentData:data4,parentDataProperty:"conclusions",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate229.errors);
errors = vErrors.length;
}
}
if(data4.templates !== undefined && func0.call(data4, "templates")){
if(!(validate229(data4.templates, {instancePath:instancePath+"/filter/templates",parentData:data4,parentDataProperty:"templates",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate229.errors);
errors = vErrors.length;
}
}
if(data4.outcomes !== undefined && func0.call(data4, "outcomes")){
if(!(validate229(data4.outcomes, {instancePath:instancePath+"/filter/outcomes",parentData:data4,parentDataProperty:"outcomes",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate229.errors);
errors = vErrors.length;
}
}
}
else {
const err6 = {instancePath:instancePath+"/filter",params:{}};
vErrors = joined(vErrors, [err6]);
errors++;
}
}
if(data.flow !== undefined && func0.call(data, "flow")){
if(!(validate222(data.flow, {instancePath:instancePath+"/flow",parentData:data,parentDataProperty:"flow",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate222.errors);
errors = vErrors.length;
}
}
if(data.step !== undefined && func0.call(data, "step")){
if(!(validate224(data.step, {instancePath:instancePath+"/step",parentData:data,parentDataProperty:"step",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate224.errors);
errors = vErrors.length;
}
}
if(data.activeHours !== undefined && func0.call(data, "activeHours")){
if(!(validate81(data.activeHours, {instancePath:instancePath+"/activeHours",parentData:data,parentDataProperty:"activeHours",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate81.errors);
errors = vErrors.length;
}
}
if(data.maxRunsPerWindow !== undefined && func0.call(data, "maxRunsPerWindow")){
let data20 = data.maxRunsPerWindow;
if(data20 && typeof data20 == "object" && !Array.isArray(data20)){
if((data20.runs === undefined) || (!(func0.call(data20, "runs")))){
const err7 = {instancePath:instancePath+"/maxRunsPerWindow",params:{missingProperty: "runs"}};
vErrors = joined(vErrors, [err7]);
errors++;
}
if((data20.minutes === undefined) || (!(func0.call(data20, "minutes")))){
const err8 = {instancePath:instancePath+"/maxRunsPerWindow",params:{missingProperty: "minutes"}};
vErrors = joined(vErrors, [err8]);
errors++;
}
for(const key2 of Object.keys(data20)){
if(!(((key2 === "runs") || (key2 === "minutes")) || (pattern3.test(key2)))){
const err9 = {instancePath:instancePath+"/maxRunsPerWindow",params:{additionalProperty: key2}};
vErrors = joined(vErrors, [err9]);
errors++;
}
}
if(data20.runs !== undefined && func0.call(data20, "runs")){
if(!(validate227(data20.runs, {instancePath:instancePath+"/maxRunsPerWindow/runs",parentData:data20,parentDataProperty:"runs",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate227.errors);
errors = vErrors.length;
}
}
if(data20.minutes !== undefined && func0.call(data20, "minutes")){
let data22 = data20.minutes;
if(!(((typeof data22 == "number") && (!(data22 % 1) && !isNaN(data22))) && (isFinite(data22)))){
const err10 = {instancePath:instancePath+"/maxRunsPerWindow/minutes",params:{}};
vErrors = joined(vErrors, [err10]);
errors++;
}
if((typeof data22 == "number") && (isFinite(data22))){
if(data22 > 10080 || isNaN(data22)){
const err11 = {instancePath:instancePath+"/maxRunsPerWindow/minutes",params:{}};
vErrors = joined(vErrors, [err11]);
errors++;
}
if(data22 < 1 || isNaN(data22)){
const err12 = {instancePath:instancePath+"/maxRunsPerWindow/minutes",params:{}};
vErrors = joined(vErrors, [err12]);
errors++;
}
}
}
}
else {
const err13 = {instancePath:instancePath+"/maxRunsPerWindow",params:{}};
vErrors = joined(vErrors, [err13]);
errors++;
}
}
if(data.precheck !== undefined && func0.call(data, "precheck")){
let data23 = data.precheck;
if(Array.isArray(data23)){
if(data23.length > 50){
const err14 = {instancePath:instancePath+"/precheck",params:{}};
vErrors = joined(vErrors, [err14]);
errors++;
}
if(data23.length < 1){
const err15 = {instancePath:instancePath+"/precheck",params:{}};
vErrors = joined(vErrors, [err15]);
errors++;
}
const len0 = data23.length;
if(len0 > 0){
let data24 = data23[0];
if(typeof data24 === "string"){
if(!pattern84.test(data24)){
const err16 = {instancePath:instancePath+"/precheck/0",params:{}};
vErrors = joined(vErrors, [err16]);
errors++;
}
}
else {
const err17 = {instancePath:instancePath+"/precheck/0",params:{}};
vErrors = joined(vErrors, [err17]);
errors++;
}
}
const len1 = data23.length;
var valid4 = len1 <= 1;
if(!valid4){
for(let i0=1; i0<len1; i0++){
let data25 = data23[i0];
const _errs36 = errors;
if(typeof data25 === "string"){
if(!pattern85.test(data25)){
const err18 = {instancePath:instancePath+"/precheck/" + i0,params:{}};
vErrors = joined(vErrors, [err18]);
errors++;
}
}
else {
const err19 = {instancePath:instancePath+"/precheck/" + i0,params:{}};
vErrors = joined(vErrors, [err19]);
errors++;
}
}
}
}
else {
const err20 = {instancePath:instancePath+"/precheck",params:{}};
vErrors = joined(vErrors, [err20]);
errors++;
}
}
if(data.waitHours !== undefined && func0.call(data, "waitHours")){
let data26 = data.waitHours;
if(!(((typeof data26 == "number") && (!(data26 % 1) && !isNaN(data26))) && (isFinite(data26)))){
const err21 = {instancePath:instancePath+"/waitHours",params:{}};
vErrors = joined(vErrors, [err21]);
errors++;
}
if((typeof data26 == "number") && (isFinite(data26))){
if(data26 > 168 || isNaN(data26)){
const err22 = {instancePath:instancePath+"/waitHours",params:{}};
vErrors = joined(vErrors, [err22]);
errors++;
}
if(data26 < 0 || isNaN(data26)){
const err23 = {instancePath:instancePath+"/waitHours",params:{}};
vErrors = joined(vErrors, [err23]);
errors++;
}
}
}
}
else {
const err24 = {instancePath,params:{}};
vErrors = joined(vErrors, [err24]);
errors++;
}
validate226.errors = vErrors;
return errors === 0;
}

