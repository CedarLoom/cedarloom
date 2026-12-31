/* oxlint-disable */
// @ts-nocheck
// Written by .github/scripts/skills-doc.mjs from the forms in packages/config/src (forms.mts): each form's validator and the hash of its form.
export type Failure = { instancePath: string; params: { additionalProperty?: string; missingProperty?: string } };
type Validator = { form: string; check: { (value: unknown): boolean; errors?: Failure[] | null } };
export const validators: Record<string, Validator | undefined> = {
  "mode": { form: '0bb58be5d6f022892054d9944a3b7e7b95bb807e0e084f52b435e4b5b0ce0d36', check: validate52 },
  "labels": { form: '35c47144bc10ac7105b9f971f9920ef92e277b35987e2505ab3fad147038b7fb', check: validate53 },
  "guard": { form: '4452a5c5e85b1ed9c2c280b91b977dca69380d4be65b09c4de25d57078824ce0', check: validate76 },
  "dispatchWorkflows": { form: '314b7b774741837defce363d9c2a1f2a8f99e5c7420a9174520a9cc7cd364886', check: validate90 },
  "monitor": { form: 'c1db19d9ab75e619f0b30454efbe5f3f21e86b92fd52bab249b418262f2cceff', check: validate91 },
  "kaizen": { form: '02324c0264d29acd4e99c9977e7a9213e17e0eb92434a31aba98cb8e11d7d571', check: validate92 },
  "scoring": { form: '3af9144ad558c3844eeed092ed36b32245aa4a7c56eebc395b9b87649208d7c5', check: validate97 },
  "bench": { form: 'bce2ff81278b29461ba645973bd60b8e39dffe4afc8b741a0f028c44ba5f1124', check: validate98 },
  "reviewSpecs": { form: 'bc481abc2d4ebc5c6fa4c2d2c118bf817aab845973199f10ca6d3f9ebbbc70a7', check: validate106 },
  "reviewFindings": { form: 'c19b2a5c4c6983a6ecb8403f125db826800d7c9c898b9da5ad8b2f8787bfc0e8', check: validate107 },
  "decisions": { form: 'f79ebf4db3e07c2590881e693f463e530e873013728e03a241a90136a903e9ad', check: validate108 },
  "sensitivePaths": { form: 'c752fba4fe1fb241282bfe55f37640e82cc87aa298cf186d422a6d2f7adefa4a', check: validate109 },
  "ownerPaths": { form: '6191cfd89ee42e3771675cff07e4c1e832e7b2c4861dfcda0253215e44b9253f', check: validate112 },
  "generated": { form: '7b4fe825e3fdfd5c40f0a33bdacdfc3d4f9a66d7841e03e257b2af3ef0136913', check: validate124 },
  "trustedAuthors": { form: '5697569021e2570bc711adc92aa8dc0c90d76d6dc515f09f2c9a737b35c750e6', check: validate125 },
  "reviewBots": { form: '620c1070f0b61a2aa09977f70b7b548abca8105f3df62a0803014e5194834909', check: validate126 },
  "resumeOnReply": { form: '7cb541e84f226754a46c21c79f131fa2898354e1242456e6fd1c162bce319553', check: validate129 },
  "stacks": { form: '7cb541e84f226754a46c21c79f131fa2898354e1242456e6fd1c162bce319553', check: validate130 },
  "daysKept": { form: '5d897f94fe07db823ebd186c3a74e6b4b970b744140bc24179590b419472276c', check: validate131 },
  "branchRules": { form: '485893b0c70b5fa8440f25c392bd54c906d6e87af19b3a5d4c1653432fa6bb10', check: validate132 },
  "flow": { form: 'b14d8d1151f611402e12a40aad305e9a3af14ae3761cfb7a0e8dac302c407e3d', check: validate140 },
  "gate": { form: 'a913c52ebb240d38eb7115fbfacbf16df7f864489ee0aa436e91cc0bd8be120a', check: validate144 },
  "providers": { form: '94ffb2fc00ea0d7b1c4e8ac1fa9e17293c6ab5af22442be7131a68165511df57', check: validate145 },
  "alerts": { form: '9abe83b9dfb9f693682a9ab0b729027b34c8142e2401a49ab9f50a0ae8f3d46e', check: validate151 },
  "notify": { form: '1f1df9585047f0b2901d312a304036b2a79f3ebdb53de1e98bd79febdea5d897', check: validate152 },
  "hooks": { form: '9aab4ace35b690749c832728819c1010c4b9070f948f76fe4f8c9c2ba8e521a2', check: validate160 },
  "chat": { form: '001ed66c43afb0e696db28cc303f29d9766a893fc083acc1ec64e5aa924ef921', check: validate170 },
  "accounts": { form: '5fba2fb68bb226fa979746ed25d80578facf563446ef77cc5ae23ce2f30d9344', check: validate176 },
  "usage": { form: '0572ed5154c0599e97681d1658997f8bd7aa21ee1b6e416e7008531f70f2a102', check: validate185 },
  "pluginAgent": { form: 'bee2cf06cc74454f96f01939eb419167fcb5295b1740f83761a984a3978c7071', check: validate195 },
  "workerPermissionMode": { form: '2173dcbfdc1015e51c425acf9e9d5072874a28ad295ed9c02cec8c16d7a06fd8', check: validate196 },
  "workers": { form: '0f3dffcf5183ca9cb967090353d23e9f34486d36083ab118bfa5351eaeba46c9', check: validate197 },
  "session": { form: '1ebf1555b2944c4cc4a585c1b3c82cf19488458f73b5dabc01c7ef64cb4aee6e', check: validate221 },
  "sandbox": { form: '9f4b391a05f6d099ffd6fc9b5f41f052115263e13be5ef0f4e46c8686d08df12', check: validate223 },
  "sandboxDomains": { form: 'b73a933165952216e79c96f78f7e2a11bb79d8b0bb2098fd2df4b84514eb55c4', check: validate224 },
  "sandboxNetwork": { form: '4243c250ede3bc8b331d46d55f2f18e74a943c8f5ed1797283507b5f9194ef49', check: validate225 },
  "sandboxRuntime": { form: '4243c250ede3bc8b331d46d55f2f18e74a943c8f5ed1797283507b5f9194ef49', check: validate226 },
  "terminalCommand": { form: 'b596b806f48c2b5d2afd77db3d3aff79964cefcf157d6b992ecdcddffc0ca877', check: validate227 },
  "worktreesBesideClone": { form: '7cb541e84f226754a46c21c79f131fa2898354e1242456e6fd1c162bce319553', check: validate228 },
  "containerEngine": { form: '3541b71a0c686aa81e732b0615316b520b1dab175c8a77eb90bc43ebadce2fdd', check: validate229 },
  "caps": { form: 'e36c1c6c1a2a36d91ad82a10e0df5776a91421f6b2032e132d2f2423bff0b9cd', check: validate230 },
  "maxWorkers": { form: '7f0e8767488f652292c08c4294e60d8e12853448bd2c764aba5a822b03eae20b', check: validate233 },
  "maxOpenPullRequests": { form: '6d892361aa31ee8d9b24f2664292e55b80ec39d415f24249d2d8cfe58d469b4d', check: validate236 },
  "maxNeedsOwner": { form: '6d892361aa31ee8d9b24f2664292e55b80ec39d415f24249d2d8cfe58d469b4d', check: validate237 },
  "maxTokensPerWeek": { form: '28e50e3381c9c2461c7ea8d5fb293b9519c9aa3709cdbaeeb4e8e01d2627c8e9', check: validate238 },
  "mergeHours": { form: '4a12e7f678110fdeda2938081187cbe2c38581ffd5a89a9e6b437a700ccfd10e', check: validate240 },
  "sessionHours": { form: 'cb548d4e5187862c7e69cabe9e832ae03cec853dc2a272ddbfa924c2e89a6996', check: validate242 },
  "watch": { form: 'ea88d4af95ffe196ca4ac655a29a429d31337c87798c7ed372630726a411c0e6', check: validate243 },
  "app": { form: 'dae1bbc8a2d968a277a0f9bf78a474963aadf2349dac050f08d7a7866ac4a530', check: validate244 },
  "priority": { form: '4d415d799e8d8a6fe205d517f6eb0f7e0acae5055e2f23465d4b99211d54d5d9', check: validate248 },
  "limits": { form: '5177a88a1847e2bf2cb0d29db4073c88c093c821939279615dc2dd994576cc04', check: validate249 },
  "ownerEntry": { form: '95cf414a73a43902209e7ec8334076d935d12806c730a8b53b4cb2f442163f94', check: validate252 },
  "repoEntry": { form: '14dc49aaa1599ff0dfef7ff2848238b124d9045eef61878aa7881469f7079b16', check: validate265 },
  "areas": { form: '652032964bb689194326f624db24cf15f16f0c9ce06633492739e451738298f3', check: validate272 },
  "flow.select": { form: '7a705f7118687491ff9c155160b4f6b28923046d73e38e5351ef3878d2712a4e', check: validate275 },
  "flow.triggers": { form: '88e95e6b743519ab0762bbec5b65b34a5b2eea15b5fc2227ef88f98c48048942', check: validate280 },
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


const schema20 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"ready":{"$ref":"shared0"},"session":{"$ref":"shared0"},"needsHuman":{"$ref":"shared0"},"decision":{"$ref":"shared0"},"triage":{"$ref":"shared0"},"shape":{"$ref":"shared0"},"refine":{"$ref":"shared0"},"plan":{"$ref":"shared0"},"planAccepted":{"$ref":"shared0"},"deferred":{"$ref":"shared0"},"followUp":{"$ref":"shared0"},"removalOk":{"$ref":"shared0"},"fromBacklog":{"$ref":"shared0"},"fromMaintain":{"$ref":"shared0"},"fromImprove":{"$ref":"shared0"},"uncapped":{"$ref":"shared0"},"hooksOk":{"$ref":"shared0"},"model":{"$ref":"shared0"},"effort":{"$ref":"shared0"},"vendor":{"$ref":"shared0"},"risk":{"$ref":"shared0"}}};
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
if(data.hooksOk !== undefined && func0.call(data, "hooksOk")){
if(!(validate54(data.hooksOk, {instancePath:instancePath+"/hooksOk",parentData:data,parentDataProperty:"hooksOk",rootData,dynamicAnchors}))){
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


const pattern7 = new RegExp("^(?!\\/\\/|custom-)", "u");
const pattern8 = new RegExp("^custom-", "u");
const pattern15 = new RegExp("^(?=.*\\S)[^\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]{1,200}$", "u");
const pattern17 = new RegExp("^(?=.{1,200}$)(?![-!])[^\\s\\\\/$`'\"{}[\\]()=\\p{Cc}\\p{Cf}]+(?: (?!-)[^\\s\\\\$`'\"{}[\\]()\\p{Cc}\\p{Cf}]+)*$", "u");
const pattern18 = new RegExp("^(?=.{1,200}$)--?[^\\s=\\p{Cc}\\p{Cf}-][^\\s=\\p{Cc}\\p{Cf}]*(?:=[^\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]*)?$", "u");
const pattern19 = new RegExp("^(?=.{1,200}$)(?:~?\\/)?(?![/~!])(?!(?:.*\\/)?\\.{1,2}(?:\\/|$))(?!.*\\/(?:\\/|$))[^\\\\{}\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]+$", "u");
const pattern24 = new RegExp("^[\\w.-]{1,128}(?:\\/[\\w.-]{1,128})?$", "u");
const pattern12 = new RegExp("^(?=.*\\S)[^\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]{1,500}$", "u");

function validate77(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data === "string"){
if(!pattern12.test(data)){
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
validate77.errors = vErrors;
return errors === 0;
}

const pattern21 = new RegExp("^(?=[^]*\\S)[^\\0]{1,1000}$", "u");

function validate81(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data === "string"){
if(!pattern21.test(data)){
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


function validate80(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(Array.isArray(data)){
if(data.length > 20){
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
const _errs2 = errors;
let valid2 = false;
const _errs3 = errors;
if(!(validate81(data0, {instancePath:instancePath+"/" + i0,parentData:data,parentDataProperty:i0,rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate81.errors);
errors = vErrors.length;
}
var _valid0 = _errs3 === errors;
valid2 = valid2 || _valid0;
if(!valid2){
const _errs4 = errors;
if(data0 && typeof data0 == "object" && !Array.isArray(data0)){
if((data0.path === undefined) || (!(func0.call(data0, "path")))){
const err2 = {instancePath:instancePath+"/" + i0,params:{missingProperty: "path"}};
vErrors = joined(vErrors, [err2]);
errors++;
}
for(const key0 of Object.keys(data0)){
if(!((key0 === "path") || (pattern3.test(key0)))){
const err3 = {instancePath:instancePath+"/" + i0,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err3]);
errors++;
}
}
if(data0.path !== undefined && func0.call(data0, "path")){
if(!(validate81(data0.path, {instancePath:instancePath+"/" + i0+"/path",parentData:data0,parentDataProperty:"path",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate81.errors);
errors = vErrors.length;
}
}
}
else {
const err4 = {instancePath:instancePath+"/" + i0,params:{}};
vErrors = joined(vErrors, [err4]);
errors++;
}
var _valid0 = _errs4 === errors;
valid2 = valid2 || _valid0;
}
if(!valid2){
const err5 = {instancePath:instancePath+"/" + i0,params:{}};
vErrors = joined(vErrors, [err5]);
errors++;
}
else {
errors = _errs2;
if(vErrors !== null){
if(_errs2){
vErrors.length = _errs2;
}
else {
vErrors = null;
}
}
}
}
}
else {
const err6 = {instancePath,params:{}};
vErrors = joined(vErrors, [err6]);
errors++;
}
validate80.errors = vErrors;
return errors === 0;
}

const pattern28 = new RegExp("^(?=.{1,200}$)[\\w$-]+(?:\\.[\\w$-]+)*$", "u");

function validate86(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(Array.isArray(data)){
if(data.length > 20){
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
if(!pattern28.test(data0)){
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
}
else {
const err4 = {instancePath,params:{}};
vErrors = joined(vErrors, [err4]);
errors++;
}
validate86.errors = vErrors;
return errors === 0;
}


function validate76(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((key0 === "rules") || (key0 === "tools")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.rules !== undefined && func0.call(data, "rules")){
let data0 = data.rules;
if(data0 && typeof data0 == "object" && !Array.isArray(data0)){
for(const key1 of Object.keys(data0)){
if(!(((pattern3.test(key1)) || (pattern7.test(key1))) || (pattern8.test(key1)))){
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
if(!(validate77(data1.reason, {instancePath:instancePath+"/rules/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/reason",parentData:data1,parentDataProperty:"reason",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate77.errors);
errors = vErrors.length;
}
}
}
else {
const err5 = {instancePath:instancePath+"/rules/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),params:{}};
vErrors = joined(vErrors, [err5]);
errors++;
}
}
}
for(const key5 of Object.keys(data0)){
if(pattern8.test(key5)){
let data5 = data0[key5];
if(data5 && typeof data5 == "object" && !Array.isArray(data5)){
for(const key6 of Object.keys(data5)){
if(!(((((((key6 === "enabled") || (key6 === "description")) || (key6 === "match")) || (key6 === "action")) || (key6 === "reason")) || (key6 === "examples")) || (pattern3.test(key6)))){
const err6 = {instancePath:instancePath+"/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1"),params:{additionalProperty: key6}};
vErrors = joined(vErrors, [err6]);
errors++;
}
}
if(data5.enabled !== undefined && func0.call(data5, "enabled")){
if(typeof data5.enabled !== "boolean"){
const err7 = {instancePath:instancePath+"/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1")+"/enabled",params:{}};
vErrors = joined(vErrors, [err7]);
errors++;
}
}
if(data5.description !== undefined && func0.call(data5, "description")){
let data7 = data5.description;
if(typeof data7 === "string"){
if(!pattern15.test(data7)){
const err8 = {instancePath:instancePath+"/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1")+"/description",params:{}};
vErrors = joined(vErrors, [err8]);
errors++;
}
}
else {
const err9 = {instancePath:instancePath+"/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1")+"/description",params:{}};
vErrors = joined(vErrors, [err9]);
errors++;
}
}
if(data5.match !== undefined && func0.call(data5, "match")){
let data8 = data5.match;
if(Array.isArray(data8)){
if(data8.length > 50){
const err10 = {instancePath:instancePath+"/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1")+"/match",params:{}};
vErrors = joined(vErrors, [err10]);
errors++;
}
if(data8.length < 1){
const err11 = {instancePath:instancePath+"/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1")+"/match",params:{}};
vErrors = joined(vErrors, [err11]);
errors++;
}
const len0 = data8.length;
for(let i0=0; i0<len0; i0++){
let data9 = data8[i0];
if(data9 && typeof data9 == "object" && !Array.isArray(data9)){
for(const key7 of Object.keys(data9)){
if(!((((key7 === "command") || (key7 === "option")) || (key7 === "path")) || (pattern3.test(key7)))){
const err12 = {instancePath:instancePath+"/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1")+"/match/" + i0,params:{additionalProperty: key7}};
vErrors = joined(vErrors, [err12]);
errors++;
}
}
if(data9.command !== undefined && func0.call(data9, "command")){
let data10 = data9.command;
if(typeof data10 === "string"){
if(!pattern17.test(data10)){
const err13 = {instancePath:instancePath+"/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1")+"/match/" + i0+"/command",params:{}};
vErrors = joined(vErrors, [err13]);
errors++;
}
}
else {
const err14 = {instancePath:instancePath+"/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1")+"/match/" + i0+"/command",params:{}};
vErrors = joined(vErrors, [err14]);
errors++;
}
}
if(data9.option !== undefined && func0.call(data9, "option")){
let data11 = data9.option;
if(typeof data11 === "string"){
if(!pattern18.test(data11)){
const err15 = {instancePath:instancePath+"/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1")+"/match/" + i0+"/option",params:{}};
vErrors = joined(vErrors, [err15]);
errors++;
}
}
else {
const err16 = {instancePath:instancePath+"/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1")+"/match/" + i0+"/option",params:{}};
vErrors = joined(vErrors, [err16]);
errors++;
}
}
if(data9.path !== undefined && func0.call(data9, "path")){
let data12 = data9.path;
if(typeof data12 === "string"){
if(!pattern19.test(data12)){
const err17 = {instancePath:instancePath+"/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1")+"/match/" + i0+"/path",params:{}};
vErrors = joined(vErrors, [err17]);
errors++;
}
}
else {
const err18 = {instancePath:instancePath+"/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1")+"/match/" + i0+"/path",params:{}};
vErrors = joined(vErrors, [err18]);
errors++;
}
}
}
else {
const err19 = {instancePath:instancePath+"/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1")+"/match/" + i0,params:{}};
vErrors = joined(vErrors, [err19]);
errors++;
}
}
}
else {
const err20 = {instancePath:instancePath+"/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1")+"/match",params:{}};
vErrors = joined(vErrors, [err20]);
errors++;
}
}
if(data5.action !== undefined && func0.call(data5, "action")){
let data13 = data5.action;
if(!((data13 === "refuse") || (data13 === "ask"))){
const err21 = {instancePath:instancePath+"/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1")+"/action",params:{}};
vErrors = joined(vErrors, [err21]);
errors++;
}
}
if(data5.reason !== undefined && func0.call(data5, "reason")){
if(!(validate77(data5.reason, {instancePath:instancePath+"/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1")+"/reason",parentData:data5,parentDataProperty:"reason",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate77.errors);
errors = vErrors.length;
}
}
if(data5.examples !== undefined && func0.call(data5, "examples")){
let data15 = data5.examples;
if(data15 && typeof data15 == "object" && !Array.isArray(data15)){
if((data15.refused === undefined) || (!(func0.call(data15, "refused")))){
const err22 = {instancePath:instancePath+"/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1")+"/examples",params:{missingProperty: "refused"}};
vErrors = joined(vErrors, [err22]);
errors++;
}
if((data15.passes === undefined) || (!(func0.call(data15, "passes")))){
const err23 = {instancePath:instancePath+"/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1")+"/examples",params:{missingProperty: "passes"}};
vErrors = joined(vErrors, [err23]);
errors++;
}
for(const key8 of Object.keys(data15)){
if(!(((key8 === "refused") || (key8 === "passes")) || (pattern3.test(key8)))){
const err24 = {instancePath:instancePath+"/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1")+"/examples",params:{additionalProperty: key8}};
vErrors = joined(vErrors, [err24]);
errors++;
}
}
if(data15.refused !== undefined && func0.call(data15, "refused")){
if(!(validate80(data15.refused, {instancePath:instancePath+"/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1")+"/examples/refused",parentData:data15,parentDataProperty:"refused",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate80.errors);
errors = vErrors.length;
}
}
if(data15.passes !== undefined && func0.call(data15, "passes")){
if(!(validate80(data15.passes, {instancePath:instancePath+"/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1")+"/examples/passes",parentData:data15,parentDataProperty:"passes",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate80.errors);
errors = vErrors.length;
}
}
}
else {
const err25 = {instancePath:instancePath+"/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1")+"/examples",params:{}};
vErrors = joined(vErrors, [err25]);
errors++;
}
}
}
else {
const err26 = {instancePath:instancePath+"/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1"),params:{}};
vErrors = joined(vErrors, [err26]);
errors++;
}
}
}
}
else {
const err27 = {instancePath:instancePath+"/rules",params:{}};
vErrors = joined(vErrors, [err27]);
errors++;
}
}
if(data.tools !== undefined && func0.call(data, "tools")){
let data18 = data.tools;
if(data18 && typeof data18 == "object" && !Array.isArray(data18)){
for(const key9 of Object.keys(data18)){
if(!((pattern3.test(key9)) || (pattern24.test(key9)))){
const err28 = {instancePath:instancePath+"/tools",params:{additionalProperty: key9}};
vErrors = joined(vErrors, [err28]);
errors++;
}
}
for(const key11 of Object.keys(data18)){
if(pattern24.test(key11)){
let data19 = data18[key11];
if(data19 && typeof data19 == "object" && !Array.isArray(data19)){
for(const key12 of Object.keys(data19)){
if(!(((((key12 === "command") || (key12 === "folder")) || (key12 === "path")) || (key12 === "reads")) || (pattern3.test(key12)))){
const err29 = {instancePath:instancePath+"/tools/" + key11.replace(/~/g, "~0").replace(/\//g, "~1"),params:{additionalProperty: key12}};
vErrors = joined(vErrors, [err29]);
errors++;
}
}
if(data19.command !== undefined && func0.call(data19, "command")){
if(!(validate86(data19.command, {instancePath:instancePath+"/tools/" + key11.replace(/~/g, "~0").replace(/\//g, "~1")+"/command",parentData:data19,parentDataProperty:"command",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate86.errors);
errors = vErrors.length;
}
}
if(data19.folder !== undefined && func0.call(data19, "folder")){
if(!(validate86(data19.folder, {instancePath:instancePath+"/tools/" + key11.replace(/~/g, "~0").replace(/\//g, "~1")+"/folder",parentData:data19,parentDataProperty:"folder",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate86.errors);
errors = vErrors.length;
}
}
if(data19.path !== undefined && func0.call(data19, "path")){
if(!(validate86(data19.path, {instancePath:instancePath+"/tools/" + key11.replace(/~/g, "~0").replace(/\//g, "~1")+"/path",parentData:data19,parentDataProperty:"path",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate86.errors);
errors = vErrors.length;
}
}
if(data19.reads !== undefined && func0.call(data19, "reads")){
if(typeof data19.reads !== "boolean"){
const err30 = {instancePath:instancePath+"/tools/" + key11.replace(/~/g, "~0").replace(/\//g, "~1")+"/reads",params:{}};
vErrors = joined(vErrors, [err30]);
errors++;
}
}
}
else {
const err31 = {instancePath:instancePath+"/tools/" + key11.replace(/~/g, "~0").replace(/\//g, "~1"),params:{}};
vErrors = joined(vErrors, [err31]);
errors++;
}
}
}
}
else {
const err32 = {instancePath:instancePath+"/tools",params:{}};
vErrors = joined(vErrors, [err32]);
errors++;
}
}
}
else {
const err33 = {instancePath,params:{}};
vErrors = joined(vErrors, [err33]);
errors++;
}
validate76.errors = vErrors;
return errors === 0;
}


const pattern29 = new RegExp("^[A-Za-z0-9_][A-Za-z0-9._-]*\\.ya?ml$", "u");

function validate90(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(Array.isArray(data)){
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
let data0 = data[i0];
if(typeof data0 === "string"){
if(!pattern29.test(data0)){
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
validate90.errors = vErrors;
return errors === 0;
}



function validate91(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
validate91.errors = vErrors;
return errors === 0;
}


const pattern33 = new RegExp("^(?!.*\\.[Gg][Ii][Tt](?:#|$))[A-Za-z0-9_][A-Za-z0-9._-]*(?:\\/(?!\\.\\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,20}$", "u");

function validate93(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
validate93.errors = vErrors;
return errors === 0;
}

const pattern34 = new RegExp("^([01]\\d|2[0-3]):([0-5]\\d)-([01]\\d|2[0-3]):([0-5]\\d)$", "u");

function validate95(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data === "string"){
if(!pattern34.test(data)){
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
validate95.errors = vErrors;
return errors === 0;
}

const emptyObj0 = Object.create(null);

function validate92(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!(validate93(data1.tokensPerWeek, {instancePath:instancePath+"/auto/tokensPerWeek",parentData:data1,parentDataProperty:"tokensPerWeek",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate93.errors);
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
const indices0 = Object.create(emptyObj0);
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
if(!pattern33.test(data6)){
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
const indices1 = Object.create(emptyObj0);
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
if(!(validate95(data1.hours, {instancePath:instancePath+"/auto/hours",parentData:data1,parentDataProperty:"hours",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate95.errors);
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
validate92.errors = vErrors;
return errors === 0;
}


const pattern36 = new RegExp("[^]", "u");

function validate97(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((((key0 === "sample") || (key0 === "scorers")) || (key0 === "off")) || (pattern3.test(key0)))){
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
if(!pattern36.test(data2)){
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
const indices0 = Object.create(emptyObj0);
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
if(data.off !== undefined && func0.call(data, "off")){
let data3 = data.off;
if(Array.isArray(data3)){
const len1 = data3.length;
for(let i2=0; i2<len1; i2++){
let data4 = data3[i2];
if(typeof data4 === "string"){
if(!pattern36.test(data4)){
const err9 = {instancePath:instancePath+"/off/" + i2,params:{}};
vErrors = joined(vErrors, [err9]);
errors++;
}
}
else {
const err10 = {instancePath:instancePath+"/off/" + i2,params:{}};
vErrors = joined(vErrors, [err10]);
errors++;
}
}
let i3 = data3.length;
if(i3 > 1){
const indices1 = Object.create(emptyObj0);
for(;i3--;){
let item1 = data3[i3];
if(typeof item1 !== "string"){
continue;
}
if(typeof indices1[item1] == "number"){
const err11 = {instancePath:instancePath+"/off",params:{}};
vErrors = joined(vErrors, [err11]);
errors++;
break;
}
indices1[item1] = i3;
}
}
}
else {
const err12 = {instancePath:instancePath+"/off",params:{}};
vErrors = joined(vErrors, [err12]);
errors++;
}
}
}
else {
const err13 = {instancePath,params:{}};
vErrors = joined(vErrors, [err13]);
errors++;
}
validate97.errors = vErrors;
return errors === 0;
}


const pattern39 = new RegExp("^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$", "u");

function validate99(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!(((typeof data == "number") && (!(data % 1) && !isNaN(data))) && (isFinite(data)))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
if((typeof data == "number") && (isFinite(data))){
if(data > 99 || isNaN(data)){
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
validate99.errors = vErrors;
return errors === 0;
}


function validate102(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
validate102.errors = vErrors;
return errors === 0;
}


function validate104(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
validate104.errors = vErrors;
return errors === 0;
}


function validate98(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((((((key0 === "suites") || (key0 === "k")) || (key0 === "maxTokens")) || (key0 === "retainTrials")) || (key0 === "regression")) || (pattern3.test(key0)))){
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
if(!pattern39.test(data1)){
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
const indices0 = Object.create(emptyObj0);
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
if(!(validate99(data.k, {instancePath:instancePath+"/k",parentData:data,parentDataProperty:"k",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate99.errors);
errors = vErrors.length;
}
}
if(data.maxTokens !== undefined && func0.call(data, "maxTokens")){
if(!(validate93(data.maxTokens, {instancePath:instancePath+"/maxTokens",parentData:data,parentDataProperty:"maxTokens",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate93.errors);
errors = vErrors.length;
}
}
if(data.retainTrials !== undefined && func0.call(data, "retainTrials")){
if(!(validate102(data.retainTrials, {instancePath:instancePath+"/retainTrials",parentData:data,parentDataProperty:"retainTrials",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate102.errors);
errors = vErrors.length;
}
}
if(data.regression !== undefined && func0.call(data, "regression")){
if(!(validate104(data.regression, {instancePath:instancePath+"/regression",parentData:data,parentDataProperty:"regression",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate104.errors);
errors = vErrors.length;
}
}
}
else {
const err6 = {instancePath,params:{}};
vErrors = joined(vErrors, [err6]);
errors++;
}
validate98.errors = vErrors;
return errors === 0;
}


const pattern40 = new RegExp("^(?!\\/)(?!(?:.*\\/)?\\.{1,2}(?:\\/|$))(?!.*\\/\\/)[^*?\\\\\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]+$", "u");

function validate106(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data === "string"){
if(!pattern40.test(data)){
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
validate106.errors = vErrors;
return errors === 0;
}



function validate107(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!((data === "full") || (data === "summary"))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate107.errors = vErrors;
return errors === 0;
}



function validate108(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
validate108.errors = vErrors;
return errors === 0;
}



function validate110(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data === "string"){
if(!pattern40.test(data)){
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
validate110.errors = vErrors;
return errors === 0;
}


function validate109(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(Array.isArray(data)){
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
if(!(validate110(data[i0], {instancePath:instancePath+"/" + i0,parentData:data,parentDataProperty:i0,rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate110.errors);
errors = vErrors.length;
}
}
}
else {
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate109.errors = vErrors;
return errors === 0;
}



function validate114(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(Array.isArray(data)){
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
if(!(validate110(data[i0], {instancePath:instancePath+"/" + i0,parentData:data,parentDataProperty:i0,rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate110.errors);
errors = vErrors.length;
}
}
}
else {
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate114.errors = vErrors;
return errors === 0;
}


function validate113(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!(validate114(data.allow, {instancePath:instancePath+"/allow",parentData:data,parentDataProperty:"allow",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate114.errors);
errors = vErrors.length;
}
}
if(data.block !== undefined && func0.call(data, "block")){
if(!(validate114(data.block, {instancePath:instancePath+"/block",parentData:data,parentDataProperty:"block",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate114.errors);
errors = vErrors.length;
}
}
}
else {
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
validate113.errors = vErrors;
return errors === 0;
}


function validate112(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!(validate113(data.ciPaths, {instancePath:instancePath+"/ciPaths",parentData:data,parentDataProperty:"ciPaths",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate113.errors);
errors = vErrors.length;
}
}
if(data.hookPaths !== undefined && func0.call(data, "hookPaths")){
if(!(validate113(data.hookPaths, {instancePath:instancePath+"/hookPaths",parentData:data,parentDataProperty:"hookPaths",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate113.errors);
errors = vErrors.length;
}
}
if(data.gatePaths !== undefined && func0.call(data, "gatePaths")){
if(!(validate113(data.gatePaths, {instancePath:instancePath+"/gatePaths",parentData:data,parentDataProperty:"gatePaths",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate113.errors);
errors = vErrors.length;
}
}
if(data.trustPaths !== undefined && func0.call(data, "trustPaths")){
if(!(validate113(data.trustPaths, {instancePath:instancePath+"/trustPaths",parentData:data,parentDataProperty:"trustPaths",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate113.errors);
errors = vErrors.length;
}
}
if(data.providerPaths !== undefined && func0.call(data, "providerPaths")){
if(!(validate113(data.providerPaths, {instancePath:instancePath+"/providerPaths",parentData:data,parentDataProperty:"providerPaths",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate113.errors);
errors = vErrors.length;
}
}
if(data.supplyChainPaths !== undefined && func0.call(data, "supplyChainPaths")){
if(!(validate113(data.supplyChainPaths, {instancePath:instancePath+"/supplyChainPaths",parentData:data,parentDataProperty:"supplyChainPaths",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate113.errors);
errors = vErrors.length;
}
}
}
else {
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
validate112.errors = vErrors;
return errors === 0;
}


const pattern45 = new RegExp("^(?!\\/)(?!.*\\/$)(?!(?:.*\\/)?\\.{1,2}(?:\\/|$))(?!.*\\/\\/)[^\\\\\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]+$", "u");

function validate124(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(Array.isArray(data)){
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
let data0 = data[i0];
if(typeof data0 === "string"){
if(!pattern45.test(data0)){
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
validate124.errors = vErrors;
return errors === 0;
}



function validate125(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(Array.isArray(data)){
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
let data0 = data[i0];
if(typeof data0 === "string"){
if(!pattern36.test(data0)){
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
validate125.errors = vErrors;
return errors === 0;
}



function validate127(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(Array.isArray(data)){
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
let data0 = data[i0];
if(typeof data0 === "string"){
if(!pattern36.test(data0)){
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
validate127.errors = vErrors;
return errors === 0;
}


function validate126(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!(validate127(data.logins, {instancePath:instancePath+"/logins",parentData:data,parentDataProperty:"logins",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate127.errors);
errors = vErrors.length;
}
}
}
else {
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
validate126.errors = vErrors;
return errors === 0;
}



function validate129(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data !== "boolean"){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate129.errors = vErrors;
return errors === 0;
}



function validate130(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data !== "boolean"){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate130.errors = vErrors;
return errors === 0;
}



function validate131(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
validate131.errors = vErrors;
return errors === 0;
}


const schema52 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"signedCommits":{"type":"boolean"},"linearHistory":{"type":"boolean"},"mergeMethods":{"anyOf":[{"enum":[false]},{"type":"array","minItems":1,"items":{"enum":["merge","squash","rebase"]}}]},"requiredChecks":{"anyOf":[{"enum":[false]},{"$ref":"shared14"}]},"upToDate":{"type":"boolean"},"approvals":{"anyOf":[{"enum":[false]},{"type":"integer","minimum":1,"maximum":10}]},"codeOwners":{"enum":[false]},"lastPushApproval":{"enum":[false]},"resolvedThreads":{"type":"boolean"},"requiredReviewers":{"enum":[false]},"commitPattern":{"$ref":"shared15"},"branchPattern":{"$ref":"shared15"},"pathLimits":{"anyOf":[{"enum":[false]},{"type":"object","additionalProperties":false,"minProperties":1,"properties":{"paths":{"$ref":"shared14"},"extensions":{"$ref":"shared14"},"maxPathLength":{"type":"integer","minimum":1,"maximum":32767},"maxFileSize":{"type":"integer","minimum":1,"maximum":1099511627776}}}]}}};

function validate133(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!pattern36.test(data0)){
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
validate133.errors = vErrors;
return errors === 0;
}


function validate135(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!pattern36.test(data2)){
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
validate135.errors = vErrors;
return errors === 0;
}


function validate132(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((func0.call(schema52.properties, key0)) || (pattern3.test(key0)))){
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
if(!(validate133(data4, {instancePath:instancePath+"/requiredChecks",parentData:data,parentDataProperty:"requiredChecks",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate133.errors);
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
if(!(validate135(data.commitPattern, {instancePath:instancePath+"/commitPattern",parentData:data,parentDataProperty:"commitPattern",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate135.errors);
errors = vErrors.length;
}
}
if(data.branchPattern !== undefined && func0.call(data, "branchPattern")){
if(!(validate135(data.branchPattern, {instancePath:instancePath+"/branchPattern",parentData:data,parentDataProperty:"branchPattern",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate135.errors);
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
if(!(validate133(data13.paths, {instancePath:instancePath+"/pathLimits/paths",parentData:data13,parentDataProperty:"paths",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate133.errors);
errors = vErrors.length;
}
}
if(data13.extensions !== undefined && func0.call(data13, "extensions")){
if(!(validate133(data13.extensions, {instancePath:instancePath+"/pathLimits/extensions",parentData:data13,parentDataProperty:"extensions",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate133.errors);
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
validate132.errors = vErrors;
return errors === 0;
}


const schema55 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"gates":{},"followUps":{"type":"integer","minimum":0,"maximum":10},"recheckShare":{"type":"number","minimum":0,"maximum":1},"reviewCommand":{"type":"boolean"},"growth":{"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"percent":{"$ref":"shared8"},"lines":{"type":"integer","minimum":0,"maximum":10000}}},"points":{},"default":{"enum":["builtin/implement-review","builtin/implement","builtin/refine","builtin/shape"]},"select":{},"triggers":{},"batch":{"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"enabled":{"type":"boolean"},"flow":{},"issues":{"type":"integer","minimum":2,"maximum":20},"softFiles":{"$ref":"shared9"},"hardFiles":{"$ref":"shared9"}}}}};

function validate140(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((func0.call(schema55.properties, key0)) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.followUps !== undefined && func0.call(data, "followUps")){
let data0 = data.followUps;
if(!(((typeof data0 == "number") && (!(data0 % 1) && !isNaN(data0))) && (isFinite(data0)))){
const err1 = {instancePath:instancePath+"/followUps",params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
if((typeof data0 == "number") && (isFinite(data0))){
if(data0 > 10 || isNaN(data0)){
const err2 = {instancePath:instancePath+"/followUps",params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
if(data0 < 0 || isNaN(data0)){
const err3 = {instancePath:instancePath+"/followUps",params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
}
}
if(data.recheckShare !== undefined && func0.call(data, "recheckShare")){
let data1 = data.recheckShare;
if((typeof data1 == "number") && (isFinite(data1))){
if(data1 > 1 || isNaN(data1)){
const err4 = {instancePath:instancePath+"/recheckShare",params:{}};
vErrors = joined(vErrors, [err4]);
errors++;
}
if(data1 < 0 || isNaN(data1)){
const err5 = {instancePath:instancePath+"/recheckShare",params:{}};
vErrors = joined(vErrors, [err5]);
errors++;
}
}
else {
const err6 = {instancePath:instancePath+"/recheckShare",params:{}};
vErrors = joined(vErrors, [err6]);
errors++;
}
}
if(data.reviewCommand !== undefined && func0.call(data, "reviewCommand")){
if(typeof data.reviewCommand !== "boolean"){
const err7 = {instancePath:instancePath+"/reviewCommand",params:{}};
vErrors = joined(vErrors, [err7]);
errors++;
}
}
if(data.growth !== undefined && func0.call(data, "growth")){
let data3 = data.growth;
if(data3 && typeof data3 == "object" && !Array.isArray(data3)){
for(const key1 of Object.keys(data3)){
if(!(((key1 === "percent") || (key1 === "lines")) || (pattern3.test(key1)))){
const err8 = {instancePath:instancePath+"/growth",params:{additionalProperty: key1}};
vErrors = joined(vErrors, [err8]);
errors++;
}
}
if(data3.percent !== undefined && func0.call(data3, "percent")){
if(!(validate102(data3.percent, {instancePath:instancePath+"/growth/percent",parentData:data3,parentDataProperty:"percent",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate102.errors);
errors = vErrors.length;
}
}
if(data3.lines !== undefined && func0.call(data3, "lines")){
let data5 = data3.lines;
if(!(((typeof data5 == "number") && (!(data5 % 1) && !isNaN(data5))) && (isFinite(data5)))){
const err9 = {instancePath:instancePath+"/growth/lines",params:{}};
vErrors = joined(vErrors, [err9]);
errors++;
}
if((typeof data5 == "number") && (isFinite(data5))){
if(data5 > 10000 || isNaN(data5)){
const err10 = {instancePath:instancePath+"/growth/lines",params:{}};
vErrors = joined(vErrors, [err10]);
errors++;
}
if(data5 < 0 || isNaN(data5)){
const err11 = {instancePath:instancePath+"/growth/lines",params:{}};
vErrors = joined(vErrors, [err11]);
errors++;
}
}
}
}
else {
const err12 = {instancePath:instancePath+"/growth",params:{}};
vErrors = joined(vErrors, [err12]);
errors++;
}
}
if(data.default !== undefined && func0.call(data, "default")){
let data6 = data.default;
if(!((((data6 === "builtin/implement-review") || (data6 === "builtin/implement")) || (data6 === "builtin/refine")) || (data6 === "builtin/shape"))){
const err13 = {instancePath:instancePath+"/default",params:{}};
vErrors = joined(vErrors, [err13]);
errors++;
}
}
if(data.batch !== undefined && func0.call(data, "batch")){
let data7 = data.batch;
if(data7 && typeof data7 == "object" && !Array.isArray(data7)){
for(const key2 of Object.keys(data7)){
if(!((((((key2 === "enabled") || (key2 === "flow")) || (key2 === "issues")) || (key2 === "softFiles")) || (key2 === "hardFiles")) || (pattern3.test(key2)))){
const err14 = {instancePath:instancePath+"/batch",params:{additionalProperty: key2}};
vErrors = joined(vErrors, [err14]);
errors++;
}
}
if(data7.enabled !== undefined && func0.call(data7, "enabled")){
if(typeof data7.enabled !== "boolean"){
const err15 = {instancePath:instancePath+"/batch/enabled",params:{}};
vErrors = joined(vErrors, [err15]);
errors++;
}
}
if(data7.issues !== undefined && func0.call(data7, "issues")){
let data9 = data7.issues;
if(!(((typeof data9 == "number") && (!(data9 % 1) && !isNaN(data9))) && (isFinite(data9)))){
const err16 = {instancePath:instancePath+"/batch/issues",params:{}};
vErrors = joined(vErrors, [err16]);
errors++;
}
if((typeof data9 == "number") && (isFinite(data9))){
if(data9 > 20 || isNaN(data9)){
const err17 = {instancePath:instancePath+"/batch/issues",params:{}};
vErrors = joined(vErrors, [err17]);
errors++;
}
if(data9 < 2 || isNaN(data9)){
const err18 = {instancePath:instancePath+"/batch/issues",params:{}};
vErrors = joined(vErrors, [err18]);
errors++;
}
}
}
if(data7.softFiles !== undefined && func0.call(data7, "softFiles")){
if(!(validate104(data7.softFiles, {instancePath:instancePath+"/batch/softFiles",parentData:data7,parentDataProperty:"softFiles",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate104.errors);
errors = vErrors.length;
}
}
if(data7.hardFiles !== undefined && func0.call(data7, "hardFiles")){
if(!(validate104(data7.hardFiles, {instancePath:instancePath+"/batch/hardFiles",parentData:data7,parentDataProperty:"hardFiles",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate104.errors);
errors = vErrors.length;
}
}
}
else {
const err19 = {instancePath:instancePath+"/batch",params:{}};
vErrors = joined(vErrors, [err19]);
errors++;
}
}
}
else {
const err20 = {instancePath,params:{}};
vErrors = joined(vErrors, [err20]);
errors++;
}
validate140.errors = vErrors;
return errors === 0;
}



function validate144(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
validate144.errors = vErrors;
return errors === 0;
}


const pattern58 = new RegExp("^(?:[A-Za-z0-9][A-Za-z0-9_-]{0,99}|(?!.*\\.[Gg][Ii][Tt](?:#|$))[A-Za-z0-9_][A-Za-z0-9._-]*(?:\\/(?!\\.\\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,20})$", "u");

function validate146(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!(((((((data === "github") || (data === "linear")) || (data === "jira")) || (data === "gitlab")) || (data === "gitea")) || (data === "forgejo")) || (data === "azure"))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate146.errors = vErrors;
return errors === 0;
}


function validate149(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data === "string"){
if(!pattern33.test(data)){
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
validate149.errors = vErrors;
return errors === 0;
}


function validate145(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!(validate146(data.issues, {instancePath:instancePath+"/issues",parentData:data,parentDataProperty:"issues",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate146.errors);
errors = vErrors.length;
}
}
if(data.issueMap !== undefined && func0.call(data, "issueMap")){
let data2 = data.issueMap;
if(data2 && typeof data2 == "object" && !Array.isArray(data2)){
for(const key1 of Object.keys(data2)){
if(!((pattern3.test(key1)) || (pattern58.test(key1)))){
const err2 = {instancePath:instancePath+"/issueMap",params:{additionalProperty: key1}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
for(const key3 of Object.keys(data2)){
if(pattern58.test(key3)){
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
if(!(validate146(data3.issues, {instancePath:instancePath+"/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/issues",parentData:data3,parentDataProperty:"issues",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate146.errors);
errors = vErrors.length;
}
}
if(data3.repo !== undefined && func0.call(data3, "repo")){
if(!(validate149(data3.repo, {instancePath:instancePath+"/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/repo",parentData:data3,parentDataProperty:"repo",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate149.errors);
errors = vErrors.length;
}
}
}
else {
const err6 = {instancePath:instancePath+"/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),params:{}};
vErrors = joined(vErrors, [err6]);
errors++;
}
}
}
}
else {
const err7 = {instancePath:instancePath+"/issueMap",params:{}};
vErrors = joined(vErrors, [err7]);
errors++;
}
}
}
else {
const err8 = {instancePath,params:{}};
vErrors = joined(vErrors, [err8]);
errors++;
}
validate145.errors = vErrors;
return errors === 0;
}



function validate151(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
validate151.errors = vErrors;
return errors === 0;
}


const pattern65 = new RegExp("^\\/", "u");
const pattern69 = new RegExp("^(?!(?:con|nul|aux|prn|com[1-9]|lpt[1-9])\\/)[a-z][a-z0-9-]{0,62}[a-z0-9]\\/(?:[a-z][a-z0-9-]{0,62}[a-z0-9]|[a-z])$", "u");

function validate154(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!pattern65.test(data0)){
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
if(!pattern36.test(data1)){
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
validate154.errors = vErrors;
return errors === 0;
}


function validate153(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!pattern65.test(data0)){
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
if(!(validate154(data.command, {instancePath:instancePath+"/command",parentData:data,parentDataProperty:"command",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate154.errors);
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
validate153.errors = vErrors;
return errors === 0;
}


function validate152(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((((((key0 === "ntfy") || (key0 === "chat")) || (key0 === "heartbeat")) || (key0 === "command")) || (key0 === "providers")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.ntfy !== undefined && func0.call(data, "ntfy")){
if(!(validate153(data.ntfy, {instancePath:instancePath+"/ntfy",parentData:data,parentDataProperty:"ntfy",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
errors = vErrors.length;
}
}
if(data.chat !== undefined && func0.call(data, "chat")){
let data1 = data.chat;
if(Array.isArray(data1)){
const len0 = data1.length;
for(let i0=0; i0<len0; i0++){
let data2 = data1[i0];
if(data2 && typeof data2 == "object" && !Array.isArray(data2)){
if(Object.keys(data2).length > 2){
const err1 = {instancePath:instancePath+"/chat/" + i0,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
if(Object.keys(data2).length < 2){
const err2 = {instancePath:instancePath+"/chat/" + i0,params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
if((data2.service === undefined) || (!(func0.call(data2, "service")))){
const err3 = {instancePath:instancePath+"/chat/" + i0,params:{missingProperty: "service"}};
vErrors = joined(vErrors, [err3]);
errors++;
}
for(const key1 of Object.keys(data2)){
if(!(((key1 === "service") || (key1 === "file")) || (key1 === "command"))){
const err4 = {instancePath:instancePath+"/chat/" + i0,params:{additionalProperty: key1}};
vErrors = joined(vErrors, [err4]);
errors++;
}
}
if(data2.service !== undefined && func0.call(data2, "service")){
let data3 = data2.service;
if(!((((data3 === "slack") || (data3 === "discord")) || (data3 === "teams")) || (data3 === "google-chat"))){
const err5 = {instancePath:instancePath+"/chat/" + i0+"/service",params:{}};
vErrors = joined(vErrors, [err5]);
errors++;
}
}
if(data2.file !== undefined && func0.call(data2, "file")){
let data4 = data2.file;
if(typeof data4 === "string"){
if(!pattern65.test(data4)){
const err6 = {instancePath:instancePath+"/chat/" + i0+"/file",params:{}};
vErrors = joined(vErrors, [err6]);
errors++;
}
}
else {
const err7 = {instancePath:instancePath+"/chat/" + i0+"/file",params:{}};
vErrors = joined(vErrors, [err7]);
errors++;
}
}
if(data2.command !== undefined && func0.call(data2, "command")){
if(!(validate154(data2.command, {instancePath:instancePath+"/chat/" + i0+"/command",parentData:data2,parentDataProperty:"command",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate154.errors);
errors = vErrors.length;
}
}
}
else {
const err8 = {instancePath:instancePath+"/chat/" + i0,params:{}};
vErrors = joined(vErrors, [err8]);
errors++;
}
}
}
else {
const err9 = {instancePath:instancePath+"/chat",params:{}};
vErrors = joined(vErrors, [err9]);
errors++;
}
}
if(data.heartbeat !== undefined && func0.call(data, "heartbeat")){
if(!(validate153(data.heartbeat, {instancePath:instancePath+"/heartbeat",parentData:data,parentDataProperty:"heartbeat",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
errors = vErrors.length;
}
}
if(data.command !== undefined && func0.call(data, "command")){
if(!(validate154(data.command, {instancePath:instancePath+"/command",parentData:data,parentDataProperty:"command",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate154.errors);
errors = vErrors.length;
}
}
if(data.providers !== undefined && func0.call(data, "providers")){
let data8 = data.providers;
if(Array.isArray(data8)){
const len1 = data8.length;
for(let i1=0; i1<len1; i1++){
let data9 = data8[i1];
if(typeof data9 === "string"){
if(!pattern69.test(data9)){
const err10 = {instancePath:instancePath+"/providers/" + i1,params:{}};
vErrors = joined(vErrors, [err10]);
errors++;
}
}
else {
const err11 = {instancePath:instancePath+"/providers/" + i1,params:{}};
vErrors = joined(vErrors, [err11]);
errors++;
}
}
let i2 = data8.length;
if(i2 > 1){
const indices0 = Object.create(emptyObj0);
for(;i2--;){
let item0 = data8[i2];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
const err12 = {instancePath:instancePath+"/providers",params:{}};
vErrors = joined(vErrors, [err12]);
errors++;
break;
}
indices0[item0] = i2;
}
}
}
else {
const err13 = {instancePath:instancePath+"/providers",params:{}};
vErrors = joined(vErrors, [err13]);
errors++;
}
}
}
else {
const err14 = {instancePath,params:{}};
vErrors = joined(vErrors, [err14]);
errors++;
}
validate152.errors = vErrors;
return errors === 0;
}


const pattern72 = new RegExp("^[a-z][a-z0-9-]{0,62}[a-z0-9]$", "u");
const pattern76 = new RegExp("^[A-Za-z][A-Za-z0-9-]{0,63}$", "u");

function validate162(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data === "string"){
if(!pattern76.test(data)){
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
validate162.errors = vErrors;
return errors === 0;
}

const pattern78 = new RegExp("^[\\w-]{1,64}(?:\\.[\\w-]{1,64}){0,15}$", "u");

function validate166(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
validate166.errors = vErrors;
return errors === 0;
}


function validate160(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((key0 === "port") || (key0 === "sources")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.port !== undefined && func0.call(data, "port")){
let data0 = data.port;
if(!(((typeof data0 == "number") && (!(data0 % 1) && !isNaN(data0))) && (isFinite(data0)))){
const err1 = {instancePath:instancePath+"/port",params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
if((typeof data0 == "number") && (isFinite(data0))){
if(data0 > 65535 || isNaN(data0)){
const err2 = {instancePath:instancePath+"/port",params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
if(data0 < 1024 || isNaN(data0)){
const err3 = {instancePath:instancePath+"/port",params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
}
}
if(data.sources !== undefined && func0.call(data, "sources")){
let data1 = data.sources;
if(data1 && typeof data1 == "object" && !Array.isArray(data1)){
for(const key1 of Object.keys(data1)){
if(!((pattern3.test(key1)) || (pattern72.test(key1)))){
const err4 = {instancePath:instancePath+"/sources",params:{additionalProperty: key1}};
vErrors = joined(vErrors, [err4]);
errors++;
}
}
for(const key3 of Object.keys(data1)){
if(pattern72.test(key3)){
let data2 = data1[key3];
const _errs9 = errors;
let valid2 = false;
const _errs10 = errors;
if(data2 && typeof data2 == "object" && !Array.isArray(data2)){
if((data2.standard === undefined) || (!(func0.call(data2, "standard")))){
const err5 = {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),params:{missingProperty: "standard"}};
vErrors = joined(vErrors, [err5]);
errors++;
}
if(data2.hmac !== undefined && func0.call(data2, "hmac")){
const err6 = {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/hmac",params:{}};
vErrors = joined(vErrors, [err6]);
errors++;
}
if(data2.token !== undefined && func0.call(data2, "token")){
const err7 = {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/token",params:{}};
vErrors = joined(vErrors, [err7]);
errors++;
}
}
var _valid0 = _errs10 === errors;
valid2 = valid2 || _valid0;
if(!valid2){
const _errs15 = errors;
if(data2 && typeof data2 == "object" && !Array.isArray(data2)){
if((data2.hmac === undefined) || (!(func0.call(data2, "hmac")))){
const err8 = {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),params:{missingProperty: "hmac"}};
vErrors = joined(vErrors, [err8]);
errors++;
}
if(data2.standard !== undefined && func0.call(data2, "standard")){
const err9 = {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/standard",params:{}};
vErrors = joined(vErrors, [err9]);
errors++;
}
if(data2.token !== undefined && func0.call(data2, "token")){
const err10 = {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/token",params:{}};
vErrors = joined(vErrors, [err10]);
errors++;
}
}
var _valid0 = _errs15 === errors;
valid2 = valid2 || _valid0;
if(!valid2){
const _errs20 = errors;
if(data2 && typeof data2 == "object" && !Array.isArray(data2)){
if((data2.token === undefined) || (!(func0.call(data2, "token")))){
const err11 = {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),params:{missingProperty: "token"}};
vErrors = joined(vErrors, [err11]);
errors++;
}
if(data2.standard !== undefined && func0.call(data2, "standard")){
const err12 = {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/standard",params:{}};
vErrors = joined(vErrors, [err12]);
errors++;
}
if(data2.hmac !== undefined && func0.call(data2, "hmac")){
const err13 = {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/hmac",params:{}};
vErrors = joined(vErrors, [err13]);
errors++;
}
}
var _valid0 = _errs20 === errors;
valid2 = valid2 || _valid0;
}
}
if(!valid2){
const err14 = {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),params:{}};
vErrors = joined(vErrors, [err14]);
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
if(data2 && typeof data2 == "object" && !Array.isArray(data2)){
if((data2.repo === undefined) || (!(func0.call(data2, "repo")))){
const err15 = {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),params:{missingProperty: "repo"}};
vErrors = joined(vErrors, [err15]);
errors++;
}
if((data2.secret === undefined) || (!(func0.call(data2, "secret")))){
const err16 = {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),params:{missingProperty: "secret"}};
vErrors = joined(vErrors, [err16]);
errors++;
}
if((data2.title === undefined) || (!(func0.call(data2, "title")))){
const err17 = {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),params:{missingProperty: "title"}};
vErrors = joined(vErrors, [err17]);
errors++;
}
for(const key4 of Object.keys(data2)){
if(!(((((((((key4 === "repo") || (key4 === "standard")) || (key4 === "hmac")) || (key4 === "token")) || (key4 === "secret")) || (key4 === "title")) || (key4 === "link")) || (key4 === "alert")) || (pattern3.test(key4)))){
const err18 = {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),params:{additionalProperty: key4}};
vErrors = joined(vErrors, [err18]);
errors++;
}
}
if(data2.repo !== undefined && func0.call(data2, "repo")){
if(!(validate149(data2.repo, {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/repo",parentData:data2,parentDataProperty:"repo",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate149.errors);
errors = vErrors.length;
}
}
if(data2.standard !== undefined && func0.call(data2, "standard")){
if(!(data2.standard === true)){
const err19 = {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/standard",params:{}};
vErrors = joined(vErrors, [err19]);
errors++;
}
}
if(data2.hmac !== undefined && func0.call(data2, "hmac")){
if(!(validate162(data2.hmac, {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/hmac",parentData:data2,parentDataProperty:"hmac",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate162.errors);
errors = vErrors.length;
}
}
if(data2.token !== undefined && func0.call(data2, "token")){
if(!(validate162(data2.token, {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/token",parentData:data2,parentDataProperty:"token",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate162.errors);
errors = vErrors.length;
}
}
if(data2.secret !== undefined && func0.call(data2, "secret")){
let data13 = data2.secret;
if(data13 && typeof data13 == "object" && !Array.isArray(data13)){
if(Object.keys(data13).length > 1){
const err20 = {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/secret",params:{}};
vErrors = joined(vErrors, [err20]);
errors++;
}
if(Object.keys(data13).length < 1){
const err21 = {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/secret",params:{}};
vErrors = joined(vErrors, [err21]);
errors++;
}
for(const key5 of Object.keys(data13)){
if(!((key5 === "file") || (key5 === "command"))){
const err22 = {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/secret",params:{additionalProperty: key5}};
vErrors = joined(vErrors, [err22]);
errors++;
}
}
if(data13.file !== undefined && func0.call(data13, "file")){
let data14 = data13.file;
if(typeof data14 === "string"){
if(!pattern65.test(data14)){
const err23 = {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/secret/file",params:{}};
vErrors = joined(vErrors, [err23]);
errors++;
}
}
else {
const err24 = {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/secret/file",params:{}};
vErrors = joined(vErrors, [err24]);
errors++;
}
}
if(data13.command !== undefined && func0.call(data13, "command")){
if(!(validate154(data13.command, {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/secret/command",parentData:data13,parentDataProperty:"command",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate154.errors);
errors = vErrors.length;
}
}
}
else {
const err25 = {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/secret",params:{}};
vErrors = joined(vErrors, [err25]);
errors++;
}
}
if(data2.title !== undefined && func0.call(data2, "title")){
if(!(validate166(data2.title, {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/title",parentData:data2,parentDataProperty:"title",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate166.errors);
errors = vErrors.length;
}
}
if(data2.link !== undefined && func0.call(data2, "link")){
if(!(validate166(data2.link, {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/link",parentData:data2,parentDataProperty:"link",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate166.errors);
errors = vErrors.length;
}
}
if(data2.alert !== undefined && func0.call(data2, "alert")){
if(!(validate166(data2.alert, {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/alert",parentData:data2,parentDataProperty:"alert",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate166.errors);
errors = vErrors.length;
}
}
}
else {
const err26 = {instancePath:instancePath+"/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),params:{}};
vErrors = joined(vErrors, [err26]);
errors++;
}
}
}
}
else {
const err27 = {instancePath:instancePath+"/sources",params:{}};
vErrors = joined(vErrors, [err27]);
errors++;
}
}
}
else {
const err28 = {instancePath,params:{}};
vErrors = joined(vErrors, [err28]);
errors++;
}
validate160.errors = vErrors;
return errors === 0;
}


const pattern83 = new RegExp("^T[A-Z0-9]{2,20}:[UW][A-Z0-9]{2,20}$", "u");
const pattern81 = new RegExp("^[1-9]\\d{0,19}$", "u");

function validate171(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
if((data.token === undefined) || (!(func0.call(data, "token")))){
const err0 = {instancePath,params:{missingProperty: "token"}};
vErrors = joined(vErrors, [err0]);
errors++;
}
if((data.account === undefined) || (!(func0.call(data, "account")))){
const err1 = {instancePath,params:{missingProperty: "account"}};
vErrors = joined(vErrors, [err1]);
errors++;
}
for(const key0 of Object.keys(data)){
if(!(((key0 === "token") || (key0 === "account")) || (pattern3.test(key0)))){
const err2 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
if(data.token !== undefined && func0.call(data, "token")){
if(!(validate153(data.token, {instancePath:instancePath+"/token",parentData:data,parentDataProperty:"token",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
errors = vErrors.length;
}
}
if(data.account !== undefined && func0.call(data, "account")){
let data1 = data.account;
if(typeof data1 === "string"){
if(!pattern81.test(data1)){
const err3 = {instancePath:instancePath+"/account",params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
}
else {
const err4 = {instancePath:instancePath+"/account",params:{}};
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
validate171.errors = vErrors;
return errors === 0;
}


function validate170(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((((key0 === "telegram") || (key0 === "discord")) || (key0 === "slack")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.telegram !== undefined && func0.call(data, "telegram")){
if(!(validate171(data.telegram, {instancePath:instancePath+"/telegram",parentData:data,parentDataProperty:"telegram",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate171.errors);
errors = vErrors.length;
}
}
if(data.discord !== undefined && func0.call(data, "discord")){
if(!(validate171(data.discord, {instancePath:instancePath+"/discord",parentData:data,parentDataProperty:"discord",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate171.errors);
errors = vErrors.length;
}
}
if(data.slack !== undefined && func0.call(data, "slack")){
let data2 = data.slack;
if(data2 && typeof data2 == "object" && !Array.isArray(data2)){
if((data2.token === undefined) || (!(func0.call(data2, "token")))){
const err1 = {instancePath:instancePath+"/slack",params:{missingProperty: "token"}};
vErrors = joined(vErrors, [err1]);
errors++;
}
if((data2.account === undefined) || (!(func0.call(data2, "account")))){
const err2 = {instancePath:instancePath+"/slack",params:{missingProperty: "account"}};
vErrors = joined(vErrors, [err2]);
errors++;
}
for(const key1 of Object.keys(data2)){
if(!(((key1 === "token") || (key1 === "account")) || (pattern3.test(key1)))){
const err3 = {instancePath:instancePath+"/slack",params:{additionalProperty: key1}};
vErrors = joined(vErrors, [err3]);
errors++;
}
}
if(data2.token !== undefined && func0.call(data2, "token")){
if(!(validate153(data2.token, {instancePath:instancePath+"/slack/token",parentData:data2,parentDataProperty:"token",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
errors = vErrors.length;
}
}
if(data2.account !== undefined && func0.call(data2, "account")){
let data4 = data2.account;
if(typeof data4 === "string"){
if(!pattern83.test(data4)){
const err4 = {instancePath:instancePath+"/slack/account",params:{}};
vErrors = joined(vErrors, [err4]);
errors++;
}
}
else {
const err5 = {instancePath:instancePath+"/slack/account",params:{}};
vErrors = joined(vErrors, [err5]);
errors++;
}
}
}
else {
const err6 = {instancePath:instancePath+"/slack",params:{}};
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
validate170.errors = vErrors;
return errors === 0;
}



function validate178(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data === "string"){
if(!pattern69.test(data)){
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
validate178.errors = vErrors;
return errors === 0;
}


function validate177(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!(validate178(data, {instancePath,parentData,parentDataProperty,rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate178.errors);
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
validate177.errors = vErrors;
return errors === 0;
}


function validate176(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!(validate177(data.claude, {instancePath:instancePath+"/claude",parentData:data,parentDataProperty:"claude",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate177.errors);
errors = vErrors.length;
}
}
if(data.codex !== undefined && func0.call(data, "codex")){
if(!(validate177(data.codex, {instancePath:instancePath+"/codex",parentData:data,parentDataProperty:"codex",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate177.errors);
errors = vErrors.length;
}
}
if(data.antigravity !== undefined && func0.call(data, "antigravity")){
if(!(validate177(data.antigravity, {instancePath:instancePath+"/antigravity",parentData:data,parentDataProperty:"antigravity",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate177.errors);
errors = vErrors.length;
}
}
if(data.opencode !== undefined && func0.call(data, "opencode")){
if(!(validate177(data.opencode, {instancePath:instancePath+"/opencode",parentData:data,parentDataProperty:"opencode",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate177.errors);
errors = vErrors.length;
}
}
if(data.copilot !== undefined && func0.call(data, "copilot")){
if(!(validate177(data.copilot, {instancePath:instancePath+"/copilot",parentData:data,parentDataProperty:"copilot",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate177.errors);
errors = vErrors.length;
}
}
}
else {
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
validate176.errors = vErrors;
return errors === 0;
}



function validate187(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
validate187.errors = vErrors;
return errors === 0;
}


function validate186(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!(validate187(data.fiveHour, {instancePath:instancePath+"/fiveHour",parentData:data,parentDataProperty:"fiveHour",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate187.errors);
errors = vErrors.length;
}
}
if(data.weekly !== undefined && func0.call(data, "weekly")){
if(!(validate187(data.weekly, {instancePath:instancePath+"/weekly",parentData:data,parentDataProperty:"weekly",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate187.errors);
errors = vErrors.length;
}
}
}
else {
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
validate186.errors = vErrors;
return errors === 0;
}


function validate185(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!(validate186(data0.claude, {instancePath:instancePath+"/lines/claude",parentData:data0,parentDataProperty:"claude",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate186.errors);
errors = vErrors.length;
}
}
if(data0.codex !== undefined && func0.call(data0, "codex")){
if(!(validate186(data0.codex, {instancePath:instancePath+"/lines/codex",parentData:data0,parentDataProperty:"codex",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate186.errors);
errors = vErrors.length;
}
}
if(data0.antigravity !== undefined && func0.call(data0, "antigravity")){
if(!(validate186(data0.antigravity, {instancePath:instancePath+"/lines/antigravity",parentData:data0,parentDataProperty:"antigravity",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate186.errors);
errors = vErrors.length;
}
}
if(data0.opencode !== undefined && func0.call(data0, "opencode")){
if(!(validate186(data0.opencode, {instancePath:instancePath+"/lines/opencode",parentData:data0,parentDataProperty:"opencode",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate186.errors);
errors = vErrors.length;
}
}
if(data0.copilot !== undefined && func0.call(data0, "copilot")){
if(!(validate186(data0.copilot, {instancePath:instancePath+"/lines/copilot",parentData:data0,parentDataProperty:"copilot",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate186.errors);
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
validate185.errors = vErrors;
return errors === 0;
}



function validate195(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!((((data === "claude") || (data === "codex")) || (data === "antigravity")) || (data === "copilot"))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate195.errors = vErrors;
return errors === 0;
}



function validate196(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!(((((data === "default") || (data === "acceptEdits")) || (data === "auto")) || (data === "dontAsk")) || (data === "bypassPermissions"))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate196.errors = vErrors;
return errors === 0;
}


const pattern91 = new RegExp("^Iv[0-9A-Za-z.]{2,64}$", "u");
const pattern93 = new RegExp("^https?:\\/\\/[A-Za-z0-9._:\\[\\]-]+(?:\\/[A-Za-z0-9._~!$&'()*+,;=:@%\\/-]*)?$", "u");
const pattern94 = new RegExp("^(?:https:\\/\\/[A-Za-z0-9._:\\[\\]-]+|http:\\/\\/(?:localhost|127\\.0\\.0\\.1|\\[::1\\])(?::\\d{1,5})?)(?:\\/[A-Za-z0-9._~!$&'()*+,;=:@%\\/-]*)?$", "u");

function validate213(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data === "string"){
if(!pattern94.test(data)){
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
validate213.errors = vErrors;
return errors === 0;
}


function validate197(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((((((key0 === "tokens") || (key0 === "models")) || (key0 === "signingKey")) || (key0 === "claudeToken")) || (key0 === "codexToken")) || (key0 === "antigravityToken")) || (pattern3.test(key0)))){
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
if(!(validate153(data1, {instancePath:instancePath+"/tokens/github",parentData:data0,parentDataProperty:"github",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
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
if(!(((key3 === "client") || (key3 === "key")) || (key3 === "approve"))){
const err6 = {instancePath:instancePath+"/tokens/github/app",params:{additionalProperty: key3}};
vErrors = joined(vErrors, [err6]);
errors++;
}
}
if(data2.client !== undefined && func0.call(data2, "client")){
let data3 = data2.client;
if(typeof data3 === "string"){
if(!pattern91.test(data3)){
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
if(!(validate153(data2.key, {instancePath:instancePath+"/tokens/github/app/key",parentData:data2,parentDataProperty:"key",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
errors = vErrors.length;
}
}
if(data2.approve !== undefined && func0.call(data2, "approve")){
if(typeof data2.approve !== "boolean"){
const err9 = {instancePath:instancePath+"/tokens/github/app/approve",params:{}};
vErrors = joined(vErrors, [err9]);
errors++;
}
}
}
else {
const err10 = {instancePath:instancePath+"/tokens/github/app",params:{}};
vErrors = joined(vErrors, [err10]);
errors++;
}
}
}
else {
const err11 = {instancePath:instancePath+"/tokens/github",params:{}};
vErrors = joined(vErrors, [err11]);
errors++;
}
var _valid0 = _errs8 === errors;
valid2 = valid2 || _valid0;
}
if(!valid2){
const err12 = {instancePath:instancePath+"/tokens/github",params:{}};
vErrors = joined(vErrors, [err12]);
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
if(!(validate153(data0.gitlab, {instancePath:instancePath+"/tokens/gitlab",parentData:data0,parentDataProperty:"gitlab",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
errors = vErrors.length;
}
}
if(data0.gitea !== undefined && func0.call(data0, "gitea")){
if(!(validate153(data0.gitea, {instancePath:instancePath+"/tokens/gitea",parentData:data0,parentDataProperty:"gitea",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
errors = vErrors.length;
}
}
if(data0.forgejo !== undefined && func0.call(data0, "forgejo")){
if(!(validate153(data0.forgejo, {instancePath:instancePath+"/tokens/forgejo",parentData:data0,parentDataProperty:"forgejo",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
errors = vErrors.length;
}
}
if(data0.azure !== undefined && func0.call(data0, "azure")){
if(!(validate153(data0.azure, {instancePath:instancePath+"/tokens/azure",parentData:data0,parentDataProperty:"azure",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
errors = vErrors.length;
}
}
if(data0.linear !== undefined && func0.call(data0, "linear")){
if(!(validate153(data0.linear, {instancePath:instancePath+"/tokens/linear",parentData:data0,parentDataProperty:"linear",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
errors = vErrors.length;
}
}
if(data0.jira !== undefined && func0.call(data0, "jira")){
if(!(validate153(data0.jira, {instancePath:instancePath+"/tokens/jira",parentData:data0,parentDataProperty:"jira",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
errors = vErrors.length;
}
}
}
else {
const err13 = {instancePath:instancePath+"/tokens",params:{}};
vErrors = joined(vErrors, [err13]);
errors++;
}
}
if(data.models !== undefined && func0.call(data, "models")){
let data12 = data.models;
if(data12 && typeof data12 == "object" && !Array.isArray(data12)){
for(const key4 of Object.keys(data12)){
if(!(((((((((key4 === "openrouter") || (key4 === "deepseek")) || (key4 === "moonshotai")) || (key4 === "zai")) || (key4 === "minimax")) || (key4 === "alibaba")) || (key4 === "mistral")) || (key4 === "openai-compatible")) || (pattern3.test(key4)))){
const err14 = {instancePath:instancePath+"/models",params:{additionalProperty: key4}};
vErrors = joined(vErrors, [err14]);
errors++;
}
}
if(data12.openrouter !== undefined && func0.call(data12, "openrouter")){
if(!(validate153(data12.openrouter, {instancePath:instancePath+"/models/openrouter",parentData:data12,parentDataProperty:"openrouter",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
errors = vErrors.length;
}
}
if(data12.deepseek !== undefined && func0.call(data12, "deepseek")){
if(!(validate153(data12.deepseek, {instancePath:instancePath+"/models/deepseek",parentData:data12,parentDataProperty:"deepseek",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
errors = vErrors.length;
}
}
if(data12.moonshotai !== undefined && func0.call(data12, "moonshotai")){
if(!(validate153(data12.moonshotai, {instancePath:instancePath+"/models/moonshotai",parentData:data12,parentDataProperty:"moonshotai",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
errors = vErrors.length;
}
}
if(data12.zai !== undefined && func0.call(data12, "zai")){
if(!(validate153(data12.zai, {instancePath:instancePath+"/models/zai",parentData:data12,parentDataProperty:"zai",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
errors = vErrors.length;
}
}
if(data12.minimax !== undefined && func0.call(data12, "minimax")){
if(!(validate153(data12.minimax, {instancePath:instancePath+"/models/minimax",parentData:data12,parentDataProperty:"minimax",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
errors = vErrors.length;
}
}
if(data12.alibaba !== undefined && func0.call(data12, "alibaba")){
if(!(validate153(data12.alibaba, {instancePath:instancePath+"/models/alibaba",parentData:data12,parentDataProperty:"alibaba",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
errors = vErrors.length;
}
}
if(data12.mistral !== undefined && func0.call(data12, "mistral")){
if(!(validate153(data12.mistral, {instancePath:instancePath+"/models/mistral",parentData:data12,parentDataProperty:"mistral",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
errors = vErrors.length;
}
}
if(data12["openai-compatible"] !== undefined && func0.call(data12, "openai-compatible")){
let data20 = data12["openai-compatible"];
const _errs36 = errors;
let valid6 = false;
const _errs37 = errors;
if(data20 && typeof data20 == "object" && !Array.isArray(data20)){
if((data20.baseUrl === undefined) || (!(func0.call(data20, "baseUrl")))){
const err15 = {instancePath:instancePath+"/models/openai-compatible",params:{missingProperty: "baseUrl"}};
vErrors = joined(vErrors, [err15]);
errors++;
}
for(const key5 of Object.keys(data20)){
if(!(key5 === "baseUrl")){
const err16 = {instancePath:instancePath+"/models/openai-compatible",params:{additionalProperty: key5}};
vErrors = joined(vErrors, [err16]);
errors++;
}
}
if(data20.baseUrl !== undefined && func0.call(data20, "baseUrl")){
let data21 = data20.baseUrl;
if(typeof data21 === "string"){
if(!pattern93.test(data21)){
const err17 = {instancePath:instancePath+"/models/openai-compatible/baseUrl",params:{}};
vErrors = joined(vErrors, [err17]);
errors++;
}
}
else {
const err18 = {instancePath:instancePath+"/models/openai-compatible/baseUrl",params:{}};
vErrors = joined(vErrors, [err18]);
errors++;
}
}
}
else {
const err19 = {instancePath:instancePath+"/models/openai-compatible",params:{}};
vErrors = joined(vErrors, [err19]);
errors++;
}
var _valid1 = _errs37 === errors;
valid6 = valid6 || _valid1;
if(!valid6){
const _errs42 = errors;
if(data20 && typeof data20 == "object" && !Array.isArray(data20)){
if((data20.baseUrl === undefined) || (!(func0.call(data20, "baseUrl")))){
const err20 = {instancePath:instancePath+"/models/openai-compatible",params:{missingProperty: "baseUrl"}};
vErrors = joined(vErrors, [err20]);
errors++;
}
if((data20.file === undefined) || (!(func0.call(data20, "file")))){
const err21 = {instancePath:instancePath+"/models/openai-compatible",params:{missingProperty: "file"}};
vErrors = joined(vErrors, [err21]);
errors++;
}
for(const key6 of Object.keys(data20)){
if(!((key6 === "baseUrl") || (key6 === "file"))){
const err22 = {instancePath:instancePath+"/models/openai-compatible",params:{additionalProperty: key6}};
vErrors = joined(vErrors, [err22]);
errors++;
}
}
if(data20.baseUrl !== undefined && func0.call(data20, "baseUrl")){
if(!(validate213(data20.baseUrl, {instancePath:instancePath+"/models/openai-compatible/baseUrl",parentData:data20,parentDataProperty:"baseUrl",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate213.errors);
errors = vErrors.length;
}
}
if(data20.file !== undefined && func0.call(data20, "file")){
let data23 = data20.file;
if(typeof data23 === "string"){
if(!pattern65.test(data23)){
const err23 = {instancePath:instancePath+"/models/openai-compatible/file",params:{}};
vErrors = joined(vErrors, [err23]);
errors++;
}
}
else {
const err24 = {instancePath:instancePath+"/models/openai-compatible/file",params:{}};
vErrors = joined(vErrors, [err24]);
errors++;
}
}
}
else {
const err25 = {instancePath:instancePath+"/models/openai-compatible",params:{}};
vErrors = joined(vErrors, [err25]);
errors++;
}
var _valid1 = _errs42 === errors;
valid6 = valid6 || _valid1;
if(!valid6){
const _errs48 = errors;
if(data20 && typeof data20 == "object" && !Array.isArray(data20)){
if((data20.baseUrl === undefined) || (!(func0.call(data20, "baseUrl")))){
const err26 = {instancePath:instancePath+"/models/openai-compatible",params:{missingProperty: "baseUrl"}};
vErrors = joined(vErrors, [err26]);
errors++;
}
if((data20.command === undefined) || (!(func0.call(data20, "command")))){
const err27 = {instancePath:instancePath+"/models/openai-compatible",params:{missingProperty: "command"}};
vErrors = joined(vErrors, [err27]);
errors++;
}
for(const key7 of Object.keys(data20)){
if(!((key7 === "baseUrl") || (key7 === "command"))){
const err28 = {instancePath:instancePath+"/models/openai-compatible",params:{additionalProperty: key7}};
vErrors = joined(vErrors, [err28]);
errors++;
}
}
if(data20.baseUrl !== undefined && func0.call(data20, "baseUrl")){
if(!(validate213(data20.baseUrl, {instancePath:instancePath+"/models/openai-compatible/baseUrl",parentData:data20,parentDataProperty:"baseUrl",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate213.errors);
errors = vErrors.length;
}
}
if(data20.command !== undefined && func0.call(data20, "command")){
if(!(validate154(data20.command, {instancePath:instancePath+"/models/openai-compatible/command",parentData:data20,parentDataProperty:"command",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate154.errors);
errors = vErrors.length;
}
}
}
else {
const err29 = {instancePath:instancePath+"/models/openai-compatible",params:{}};
vErrors = joined(vErrors, [err29]);
errors++;
}
var _valid1 = _errs48 === errors;
valid6 = valid6 || _valid1;
}
}
if(!valid6){
const err30 = {instancePath:instancePath+"/models/openai-compatible",params:{}};
vErrors = joined(vErrors, [err30]);
errors++;
}
else {
errors = _errs36;
if(vErrors !== null){
if(_errs36){
vErrors.length = _errs36;
}
else {
vErrors = null;
}
}
}
}
}
else {
const err31 = {instancePath:instancePath+"/models",params:{}};
vErrors = joined(vErrors, [err31]);
errors++;
}
}
if(data.signingKey !== undefined && func0.call(data, "signingKey")){
if(!(validate153(data.signingKey, {instancePath:instancePath+"/signingKey",parentData:data,parentDataProperty:"signingKey",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
errors = vErrors.length;
}
}
if(data.claudeToken !== undefined && func0.call(data, "claudeToken")){
if(!(validate153(data.claudeToken, {instancePath:instancePath+"/claudeToken",parentData:data,parentDataProperty:"claudeToken",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
errors = vErrors.length;
}
}
if(data.codexToken !== undefined && func0.call(data, "codexToken")){
if(!(validate153(data.codexToken, {instancePath:instancePath+"/codexToken",parentData:data,parentDataProperty:"codexToken",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
errors = vErrors.length;
}
}
if(data.antigravityToken !== undefined && func0.call(data, "antigravityToken")){
if(!(validate153(data.antigravityToken, {instancePath:instancePath+"/antigravityToken",parentData:data,parentDataProperty:"antigravityToken",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate153.errors);
errors = vErrors.length;
}
}
}
else {
const err32 = {instancePath,params:{}};
vErrors = joined(vErrors, [err32]);
errors++;
}
validate197.errors = vErrors;
return errors === 0;
}



function validate221(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!(validate178(data, {instancePath,parentData,parentDataProperty,rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate178.errors);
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
validate221.errors = vErrors;
return errors === 0;
}



function validate223(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!((((data === "none") || (data === "srt")) || (data === "podman")) || (data === "docker"))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate223.errors = vErrors;
return errors === 0;
}


const pattern96 = new RegExp("^(?=.{1,253}$)(?:\\*\\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$", "u");

function validate224(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!pattern96.test(data0)){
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
validate224.errors = vErrors;
return errors === 0;
}


const pattern97 = new RegExp("^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$", "u");

function validate225(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data === "string"){
if(!pattern97.test(data)){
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
validate225.errors = vErrors;
return errors === 0;
}



function validate226(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data === "string"){
if(!pattern97.test(data)){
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
validate226.errors = vErrors;
return errors === 0;
}



function validate227(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!pattern36.test(data0)){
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
validate227.errors = vErrors;
return errors === 0;
}



function validate228(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data !== "boolean"){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate228.errors = vErrors;
return errors === 0;
}



function validate229(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!((data === "podman") || (data === "docker"))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate229.errors = vErrors;
return errors === 0;
}



function validate231(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
validate231.errors = vErrors;
return errors === 0;
}


function validate230(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!(validate231(data3, {instancePath:instancePath+"/waits",parentData:data,parentDataProperty:"waits",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate231.errors);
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
validate230.errors = vErrors;
return errors === 0;
}



function validate234(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
validate234.errors = vErrors;
return errors === 0;
}


function validate233(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!(validate234(data, {instancePath,parentData,parentDataProperty,rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate234.errors);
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
validate233.errors = vErrors;
return errors === 0;
}



function validate236(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
validate236.errors = vErrors;
return errors === 0;
}



function validate237(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
validate237.errors = vErrors;
return errors === 0;
}



function validate238(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!(validate93(data, {instancePath,parentData,parentDataProperty,rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate93.errors);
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
validate238.errors = vErrors;
return errors === 0;
}



function validate240(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!(validate95(data, {instancePath,parentData,parentDataProperty,rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate95.errors);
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
validate240.errors = vErrors;
return errors === 0;
}



function validate242(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
validate242.errors = vErrors;
return errors === 0;
}


const pattern102 = new RegExp("^([01]\\d|2[0-3]):[0-5]\\d$", "u");

function validate243(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((((key0 === "cleanupTime") || (key0 === "logLevel")) || (key0 === "logDays")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.cleanupTime !== undefined && func0.call(data, "cleanupTime")){
let data0 = data.cleanupTime;
if(typeof data0 === "string"){
if(!pattern102.test(data0)){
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
validate243.errors = vErrors;
return errors === 0;
}



function validate244(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((((key0 === "stalePollMinutes") || (key0 === "failedTaskHours")) || (key0 === "usageNearPoints")) || (key0 === "stuckMinutes")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.stalePollMinutes !== undefined && func0.call(data, "stalePollMinutes")){
if(!(validate93(data.stalePollMinutes, {instancePath:instancePath+"/stalePollMinutes",parentData:data,parentDataProperty:"stalePollMinutes",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate93.errors);
errors = vErrors.length;
}
}
if(data.failedTaskHours !== undefined && func0.call(data, "failedTaskHours")){
let data1 = data.failedTaskHours;
if(!(((typeof data1 == "number") && (!(data1 % 1) && !isNaN(data1))) && (isFinite(data1)))){
const err1 = {instancePath:instancePath+"/failedTaskHours",params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
if((typeof data1 == "number") && (isFinite(data1))){
if(data1 > 8760 || isNaN(data1)){
const err2 = {instancePath:instancePath+"/failedTaskHours",params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
if(data1 < 1 || isNaN(data1)){
const err3 = {instancePath:instancePath+"/failedTaskHours",params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
}
}
if(data.usageNearPoints !== undefined && func0.call(data, "usageNearPoints")){
if(!(validate99(data.usageNearPoints, {instancePath:instancePath+"/usageNearPoints",parentData:data,parentDataProperty:"usageNearPoints",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate99.errors);
errors = vErrors.length;
}
}
if(data.stuckMinutes !== undefined && func0.call(data, "stuckMinutes")){
if(!(validate93(data.stuckMinutes, {instancePath:instancePath+"/stuckMinutes",parentData:data,parentDataProperty:"stuckMinutes",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate93.errors);
errors = vErrors.length;
}
}
}
else {
const err4 = {instancePath,params:{}};
vErrors = joined(vErrors, [err4]);
errors++;
}
validate244.errors = vErrors;
return errors === 0;
}



function validate248(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!(((data === "high") || (data === "normal")) || (data === "low"))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate248.errors = vErrors;
return errors === 0;
}



function validate249(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!(validate234(data.maxWorkers, {instancePath:instancePath+"/maxWorkers",parentData:data,parentDataProperty:"maxWorkers",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate234.errors);
errors = vErrors.length;
}
}
if(data.maxOpenPullRequests !== undefined && func0.call(data, "maxOpenPullRequests")){
if(!(validate104(data.maxOpenPullRequests, {instancePath:instancePath+"/maxOpenPullRequests",parentData:data,parentDataProperty:"maxOpenPullRequests",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate104.errors);
errors = vErrors.length;
}
}
}
else {
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
validate249.errors = vErrors;
return errors === 0;
}



function validate253(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(!(((data === "all") || (data === "mine")) || (data === "mine-and-shared"))){
const err0 = {instancePath,params:{}};
vErrors = joined(vErrors, [err0]);
errors++;
}
validate253.errors = vErrors;
return errors === 0;
}


function validate255(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!(validate178(data, {instancePath,parentData,parentDataProperty,rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate178.errors);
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
validate255.errors = vErrors;
return errors === 0;
}


function validate258(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!(validate234(data, {instancePath,parentData,parentDataProperty,rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate234.errors);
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
validate258.errors = vErrors;
return errors === 0;
}


function validate262(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!(validate93(data, {instancePath,parentData,parentDataProperty,rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate93.errors);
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
validate262.errors = vErrors;
return errors === 0;
}


function validate252(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((((((((key0 === "workMode") || (key0 === "whoseWork")) || (key0 === "priority")) || (key0 === "autonomy")) || (key0 === "session")) || (key0 === "maxWorkers")) || (key0 === "maxOpenPullRequests")) || (key0 === "maxTokensPerWeek")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.workMode !== undefined && func0.call(data, "workMode")){
let data0 = data.workMode;
if(!(((data0 === "off") || (data0 === "maintain")) || (data0 === "active"))){
const err1 = {instancePath:instancePath+"/workMode",params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
if(data.whoseWork !== undefined && func0.call(data, "whoseWork")){
if(!(validate253(data.whoseWork, {instancePath:instancePath+"/whoseWork",parentData:data,parentDataProperty:"whoseWork",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate253.errors);
errors = vErrors.length;
}
}
if(data.priority !== undefined && func0.call(data, "priority")){
let data2 = data.priority;
if(!(((data2 === "high") || (data2 === "normal")) || (data2 === "low"))){
const err2 = {instancePath:instancePath+"/priority",params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
if(data.session !== undefined && func0.call(data, "session")){
if(!(validate255(data.session, {instancePath:instancePath+"/session",parentData:data,parentDataProperty:"session",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate255.errors);
errors = vErrors.length;
}
}
if(data.maxWorkers !== undefined && func0.call(data, "maxWorkers")){
if(!(validate258(data.maxWorkers, {instancePath:instancePath+"/maxWorkers",parentData:data,parentDataProperty:"maxWorkers",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate258.errors);
errors = vErrors.length;
}
}
if(data.maxOpenPullRequests !== undefined && func0.call(data, "maxOpenPullRequests")){
if(!(validate104(data.maxOpenPullRequests, {instancePath:instancePath+"/maxOpenPullRequests",parentData:data,parentDataProperty:"maxOpenPullRequests",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate104.errors);
errors = vErrors.length;
}
}
if(data.maxTokensPerWeek !== undefined && func0.call(data, "maxTokensPerWeek")){
if(!(validate262(data.maxTokensPerWeek, {instancePath:instancePath+"/maxTokensPerWeek",parentData:data,parentDataProperty:"maxTokensPerWeek",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate262.errors);
errors = vErrors.length;
}
}
}
else {
const err3 = {instancePath,params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
validate252.errors = vErrors;
return errors === 0;
}


const schema105 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"path":{},"watched":{"type":"boolean"},"workMode":{"enum":["off","maintain","active"]},"whoseWork":{"$ref":"shared30"},"priority":{"enum":["high","normal","low"]},"autonomy":{},"session":{"$ref":"shared31"},"maxWorkers":{"$ref":"shared32"},"maxOpenPullRequests":{"$ref":"shared9"},"maxTokensPerWeek":{"$ref":"shared33"},"areas":{},"try":{"type":"array","minItems":1,"items":{"$ref":"shared14"}}}};

function validate265(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((func0.call(schema105.properties, key0)) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
vErrors = joined(vErrors, [err0]);
errors++;
}
}
if(data.watched !== undefined && func0.call(data, "watched")){
if(typeof data.watched !== "boolean"){
const err1 = {instancePath:instancePath+"/watched",params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
}
if(data.workMode !== undefined && func0.call(data, "workMode")){
let data1 = data.workMode;
if(!(((data1 === "off") || (data1 === "maintain")) || (data1 === "active"))){
const err2 = {instancePath:instancePath+"/workMode",params:{}};
vErrors = joined(vErrors, [err2]);
errors++;
}
}
if(data.whoseWork !== undefined && func0.call(data, "whoseWork")){
if(!(validate253(data.whoseWork, {instancePath:instancePath+"/whoseWork",parentData:data,parentDataProperty:"whoseWork",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate253.errors);
errors = vErrors.length;
}
}
if(data.priority !== undefined && func0.call(data, "priority")){
let data3 = data.priority;
if(!(((data3 === "high") || (data3 === "normal")) || (data3 === "low"))){
const err3 = {instancePath:instancePath+"/priority",params:{}};
vErrors = joined(vErrors, [err3]);
errors++;
}
}
if(data.session !== undefined && func0.call(data, "session")){
if(!(validate255(data.session, {instancePath:instancePath+"/session",parentData:data,parentDataProperty:"session",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate255.errors);
errors = vErrors.length;
}
}
if(data.maxWorkers !== undefined && func0.call(data, "maxWorkers")){
if(!(validate258(data.maxWorkers, {instancePath:instancePath+"/maxWorkers",parentData:data,parentDataProperty:"maxWorkers",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate258.errors);
errors = vErrors.length;
}
}
if(data.maxOpenPullRequests !== undefined && func0.call(data, "maxOpenPullRequests")){
if(!(validate104(data.maxOpenPullRequests, {instancePath:instancePath+"/maxOpenPullRequests",parentData:data,parentDataProperty:"maxOpenPullRequests",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate104.errors);
errors = vErrors.length;
}
}
if(data.maxTokensPerWeek !== undefined && func0.call(data, "maxTokensPerWeek")){
if(!(validate262(data.maxTokensPerWeek, {instancePath:instancePath+"/maxTokensPerWeek",parentData:data,parentDataProperty:"maxTokensPerWeek",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate262.errors);
errors = vErrors.length;
}
}
if(data.try !== undefined && func0.call(data, "try")){
let data8 = data.try;
if(Array.isArray(data8)){
if(data8.length < 1){
const err4 = {instancePath:instancePath+"/try",params:{}};
vErrors = joined(vErrors, [err4]);
errors++;
}
const len0 = data8.length;
for(let i0=0; i0<len0; i0++){
if(!(validate133(data8[i0], {instancePath:instancePath+"/try/" + i0,parentData:data8,parentDataProperty:i0,rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate133.errors);
errors = vErrors.length;
}
}
}
else {
const err5 = {instancePath:instancePath+"/try",params:{}};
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
validate265.errors = vErrors;
return errors === 0;
}



function validate272(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!(validate258(data.maxWorkers, {instancePath:instancePath+"/maxWorkers",parentData:data,parentDataProperty:"maxWorkers",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate258.errors);
errors = vErrors.length;
}
}
if(data.maxOpenPullRequests !== undefined && func0.call(data, "maxOpenPullRequests")){
if(!(validate104(data.maxOpenPullRequests, {instancePath:instancePath+"/maxOpenPullRequests",parentData:data,parentDataProperty:"maxOpenPullRequests",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate104.errors);
errors = vErrors.length;
}
}
}
else {
const err1 = {instancePath,params:{}};
vErrors = joined(vErrors, [err1]);
errors++;
}
validate272.errors = vErrors;
return errors === 0;
}


const pattern111 = new RegExp("^(?!\\/)[^\\\\\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]{1,200}$", "u");
const pattern112 = new RegExp("^[^\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]{1,100}$", "u");
const pattern113 = new RegExp("^(?:[a-z][a-z0-9-]{0,62}[a-z0-9]\\/)?[a-z][a-z0-9-]{0,62}[a-z0-9]$", "u");

function validate276(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data === "string"){
if(!pattern113.test(data)){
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
validate276.errors = vErrors;
return errors === 0;
}

const pattern114 = new RegExp("^[a-z][a-z0-9-]{0,63}$", "u");

function validate278(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(typeof data === "string"){
if(!pattern114.test(data)){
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
validate278.errors = vErrors;
return errors === 0;
}


function validate275(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
const indices0 = Object.create(emptyObj0);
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
if(!pattern33.test(data5)){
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
const indices1 = Object.create(emptyObj0);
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
if(!pattern111.test(data7)){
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
const indices2 = Object.create(emptyObj0);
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
if(!pattern112.test(data9)){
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
const indices3 = Object.create(emptyObj0);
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
if(!(validate276(data0.template, {instancePath:instancePath+"/" + i0+"/template",parentData:data0,parentDataProperty:"template",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate276.errors);
errors = vErrors.length;
}
}
if(data0.step !== undefined && func0.call(data0, "step")){
if(!(validate278(data0.step, {instancePath:instancePath+"/" + i0+"/step",parentData:data0,parentDataProperty:"step",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate278.errors);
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
validate275.errors = vErrors;
return errors === 0;
}


const schema110 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"enabled":{"type":"boolean"},"trigger":{"enum":["issue.opened","issue.labeled","issue.unlabeled","issue.assigned","issue.commented","issue.closed","issue.reopened","issue.status-changed","issue.matched","pr.opened","pr.ready","pr.review-requested","pr.reviewed","pr.checks-failed","pr.checks-passed","pr.conflicted","pr.needs-care","pr.merged","pr.closed","release.published","workflow.completed","branch.pushed","branch.red","alert.opened","run.ended","merges","schedule"]},"at":{"type":"string","pattern":"^(?:every (?:[1-46]|8|12|24)h|(?:daily|weekdays|(?:2w )?(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)|1st|2nd|3rd|[4-9]th|1\\dth|20th|21st|22nd|23rd|2[4-8]th) (?:[01]\\d|2[0-3]):[0-5]\\d)$"},"count":{"$ref":"shared36"},"filter":{"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"labels":{"$ref":"shared37"},"authors":{"$ref":"shared37"},"assignees":{"$ref":"shared37"},"statuses":{"$ref":"shared37"},"query":{"$ref":"shared37"},"branches":{"$ref":"shared37"},"reviewers":{"$ref":"shared37"},"states":{"$ref":"shared37"},"workflows":{"$ref":"shared37"},"conclusions":{"$ref":"shared37"},"templates":{"$ref":"shared37"},"outcomes":{"$ref":"shared37"}}},"flow":{"$ref":"shared34"},"step":{"$ref":"shared35"},"activeHours":{"$ref":"shared6"},"timezone":{},"maxRunsPerWindow":{"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"runs":{"$ref":"shared36"},"minutes":{"type":"integer","minimum":1,"maximum":10080}},"required":["runs","minutes"]},"models":{},"precheck":{"type":"array","minItems":1,"maxItems":50,"prefixItems":[{"type":"string","pattern":"^[A-Za-z0-9_][A-Za-z0-9._+-]{0,99}$"}],"items":{"type":"string","pattern":"^[^\\0]{0,1000}$"}},"waitHours":{"type":"integer","minimum":0,"maximum":168}}};
const pattern116 = new RegExp("^(?:every (?:[1-46]|8|12|24)h|(?:daily|weekdays|(?:2w )?(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)|1st|2nd|3rd|[4-9]th|1\\dth|20th|21st|22nd|23rd|2[4-8]th) (?:[01]\\d|2[0-3]):[0-5]\\d)$", "u");
const pattern120 = new RegExp("^[A-Za-z0-9_][A-Za-z0-9._+-]{0,99}$", "u");
const pattern121 = new RegExp("^[^\\0]{0,1000}$", "u");

function validate281(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
validate281.errors = vErrors;
return errors === 0;
}

const pattern118 = new RegExp("^[^\\s\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}](?:(?:[^\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]|\\u200d){0,253}[^\\s\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}])?$", "u");

function validate283(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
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
if(!pattern118.test(data0)){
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
const indices0 = Object.create(emptyObj0);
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
validate283.errors = vErrors;
return errors === 0;
}


function validate280(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((func0.call(schema110.properties, key0)) || (pattern3.test(key0)))){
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
if(!pattern116.test(data2)){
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
if(!(validate281(data.count, {instancePath:instancePath+"/count",parentData:data,parentDataProperty:"count",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate281.errors);
errors = vErrors.length;
}
}
if(data.filter !== undefined && func0.call(data, "filter")){
let data4 = data.filter;
if(data4 && typeof data4 == "object" && !Array.isArray(data4)){
for(const key1 of Object.keys(data4)){
if(!((func0.call(schema110.properties.filter.properties, key1)) || (pattern3.test(key1)))){
const err5 = {instancePath:instancePath+"/filter",params:{additionalProperty: key1}};
vErrors = joined(vErrors, [err5]);
errors++;
}
}
if(data4.labels !== undefined && func0.call(data4, "labels")){
if(!(validate283(data4.labels, {instancePath:instancePath+"/filter/labels",parentData:data4,parentDataProperty:"labels",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate283.errors);
errors = vErrors.length;
}
}
if(data4.authors !== undefined && func0.call(data4, "authors")){
if(!(validate283(data4.authors, {instancePath:instancePath+"/filter/authors",parentData:data4,parentDataProperty:"authors",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate283.errors);
errors = vErrors.length;
}
}
if(data4.assignees !== undefined && func0.call(data4, "assignees")){
if(!(validate283(data4.assignees, {instancePath:instancePath+"/filter/assignees",parentData:data4,parentDataProperty:"assignees",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate283.errors);
errors = vErrors.length;
}
}
if(data4.statuses !== undefined && func0.call(data4, "statuses")){
if(!(validate283(data4.statuses, {instancePath:instancePath+"/filter/statuses",parentData:data4,parentDataProperty:"statuses",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate283.errors);
errors = vErrors.length;
}
}
if(data4.query !== undefined && func0.call(data4, "query")){
if(!(validate283(data4.query, {instancePath:instancePath+"/filter/query",parentData:data4,parentDataProperty:"query",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate283.errors);
errors = vErrors.length;
}
}
if(data4.branches !== undefined && func0.call(data4, "branches")){
if(!(validate283(data4.branches, {instancePath:instancePath+"/filter/branches",parentData:data4,parentDataProperty:"branches",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate283.errors);
errors = vErrors.length;
}
}
if(data4.reviewers !== undefined && func0.call(data4, "reviewers")){
if(!(validate283(data4.reviewers, {instancePath:instancePath+"/filter/reviewers",parentData:data4,parentDataProperty:"reviewers",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate283.errors);
errors = vErrors.length;
}
}
if(data4.states !== undefined && func0.call(data4, "states")){
if(!(validate283(data4.states, {instancePath:instancePath+"/filter/states",parentData:data4,parentDataProperty:"states",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate283.errors);
errors = vErrors.length;
}
}
if(data4.workflows !== undefined && func0.call(data4, "workflows")){
if(!(validate283(data4.workflows, {instancePath:instancePath+"/filter/workflows",parentData:data4,parentDataProperty:"workflows",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate283.errors);
errors = vErrors.length;
}
}
if(data4.conclusions !== undefined && func0.call(data4, "conclusions")){
if(!(validate283(data4.conclusions, {instancePath:instancePath+"/filter/conclusions",parentData:data4,parentDataProperty:"conclusions",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate283.errors);
errors = vErrors.length;
}
}
if(data4.templates !== undefined && func0.call(data4, "templates")){
if(!(validate283(data4.templates, {instancePath:instancePath+"/filter/templates",parentData:data4,parentDataProperty:"templates",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate283.errors);
errors = vErrors.length;
}
}
if(data4.outcomes !== undefined && func0.call(data4, "outcomes")){
if(!(validate283(data4.outcomes, {instancePath:instancePath+"/filter/outcomes",parentData:data4,parentDataProperty:"outcomes",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate283.errors);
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
if(!(validate276(data.flow, {instancePath:instancePath+"/flow",parentData:data,parentDataProperty:"flow",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate276.errors);
errors = vErrors.length;
}
}
if(data.step !== undefined && func0.call(data, "step")){
if(!(validate278(data.step, {instancePath:instancePath+"/step",parentData:data,parentDataProperty:"step",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate278.errors);
errors = vErrors.length;
}
}
if(data.activeHours !== undefined && func0.call(data, "activeHours")){
if(!(validate95(data.activeHours, {instancePath:instancePath+"/activeHours",parentData:data,parentDataProperty:"activeHours",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate95.errors);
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
if(!(validate281(data20.runs, {instancePath:instancePath+"/maxRunsPerWindow/runs",parentData:data20,parentDataProperty:"runs",rootData,dynamicAnchors}))){
vErrors = joined(vErrors, validate281.errors);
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
if(!pattern120.test(data24)){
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
if(!pattern121.test(data25)){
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
validate280.errors = vErrors;
return errors === 0;
}

