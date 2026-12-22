/* oxlint-disable */
// @ts-nocheck
// Written by .github/scripts/skills-doc.mjs from the forms in packages/config/src (forms.mts): each form's validator and the hash of its form.
export type Failure = { instancePath: string; params: { additionalProperty?: string; missingProperty?: string } };
type Validator = { form: string; check: { (value: unknown): boolean; errors?: Failure[] | null } };
export const validators: Record<string, Validator | undefined> = {
  "mode": { form: '0bb58be5d6f022892054d9944a3b7e7b95bb807e0e084f52b435e4b5b0ce0d36', check: validate52 },
  "labels": { form: 'eb582b5ff15e3bef9028c2c090c13a7f00a1ef627b64f77605ac565c03fae55c', check: validate53 },
  "dispatchWorkflows": { form: '314b7b774741837defce363d9c2a1f2a8f99e5c7420a9174520a9cc7cd364886', check: validate74 },
  "monitor": { form: 'ad4c2520d7496e37ffb3947956a0c217cbcdd0d9b2134848d0ad2c760d9443be', check: validate75 },
  "kaizen": { form: 'eb1714ec50ce108a18f533ce23ad438af1ca1fa9ed941c50c5fe46d3bae6ffb8', check: validate76 },
  "scoring": { form: '87a2341f5722e390935a5d3506e5b02d312277f8361946ad123cee00f7f57d59', check: validate77 },
  "bench": { form: 'f6855a9f52f39a48725a2988da4e60010a442483dec363490dc1dc4a08ce64b4', check: validate78 },
  "merge": { form: '7cb541e84f226754a46c21c79f131fa2898354e1242456e6fd1c162bce319553', check: validate81 },
  "reviewSpecs": { form: 'bc481abc2d4ebc5c6fa4c2d2c118bf817aab845973199f10ca6d3f9ebbbc70a7', check: validate82 },
  "reviewFindings": { form: 'c19b2a5c4c6983a6ecb8403f125db826800d7c9c898b9da5ad8b2f8787bfc0e8', check: validate83 },
  "decisions": { form: 'f79ebf4db3e07c2590881e693f463e530e873013728e03a241a90136a903e9ad', check: validate84 },
  "sensitivePaths": { form: 'c752fba4fe1fb241282bfe55f37640e82cc87aa298cf186d422a6d2f7adefa4a', check: validate85 },
  "ownerPaths": { form: '6191cfd89ee42e3771675cff07e4c1e832e7b2c4861dfcda0253215e44b9253f', check: validate88 },
  "generated": { form: '7b4fe825e3fdfd5c40f0a33bdacdfc3d4f9a66d7841e03e257b2af3ef0136913', check: validate100 },
  "trustedAuthors": { form: '5697569021e2570bc711adc92aa8dc0c90d76d6dc515f09f2c9a737b35c750e6', check: validate101 },
  "reviewBots": { form: '94cdbc55b43bd4b12b79373b2348aa999be1b783cbf009b86afee1aaee1babf1', check: validate102 },
  "resumeOnReply": { form: '7cb541e84f226754a46c21c79f131fa2898354e1242456e6fd1c162bce319553', check: validate105 },
  "stacks": { form: '7cb541e84f226754a46c21c79f131fa2898354e1242456e6fd1c162bce319553', check: validate106 },
  "daysKept": { form: '5d897f94fe07db823ebd186c3a74e6b4b970b744140bc24179590b419472276c', check: validate107 },
  "flow": { form: '300378cc408d22548d6fa5995e8508e6cad2105f587906262b87a8b5adfa18b2', check: validate108 },
  "gate": { form: 'a913c52ebb240d38eb7115fbfacbf16df7f864489ee0aa436e91cc0bd8be120a', check: validate116 },
  "providers": { form: '9eb12f0e90b22298fa8104398722dcc3b83c2c7fca66d20566037659580ce700', check: validate117 },
  "alerts": { form: 'de8f9f0ea01a7b452623be124b06a4600da1310566227067a65e38a31b903900', check: validate121 },
  "notify": { form: '3a485b24659359a28f4cf4a673545d4a4a50b0428ae3651bc8c5fb6c99d0d260', check: validate122 },
  "accounts": { form: '17c27b14841672eabcd020b22368d30e4f84feebfb1fbecb359993b08cebbfd4', check: validate125 },
  "usage": { form: 'ab1cfab89b356135fadbb8318a0d0e6fd59bf71ad5fccd57bc8e8fdd1dc927c7', check: validate133 },
  "pluginAgent": { form: '82c54bd01f1a0c92f97008b0fb191f367eb008e784b17f38ece50fc376b04770', check: validate142 },
  "workerPermissionMode": { form: '2173dcbfdc1015e51c425acf9e9d5072874a28ad295ed9c02cec8c16d7a06fd8', check: validate143 },
  "workers": { form: '32bcde6df55eb1d7c67998a921cf764092397abae91442fd9ed84d0aede8cf78', check: validate144 },
  "session": { form: '1ebf1555b2944c4cc4a585c1b3c82cf19488458f73b5dabc01c7ef64cb4aee6e', check: validate159 },
  "sandbox": { form: '9f4b391a05f6d099ffd6fc9b5f41f052115263e13be5ef0f4e46c8686d08df12', check: validate161 },
  "sandboxDomains": { form: 'b73a933165952216e79c96f78f7e2a11bb79d8b0bb2098fd2df4b84514eb55c4', check: validate162 },
  "sandboxNetwork": { form: '4243c250ede3bc8b331d46d55f2f18e74a943c8f5ed1797283507b5f9194ef49', check: validate163 },
  "terminalCommand": { form: 'b596b806f48c2b5d2afd77db3d3aff79964cefcf157d6b992ecdcddffc0ca877', check: validate164 },
  "worktreesBesideClone": { form: '7cb541e84f226754a46c21c79f131fa2898354e1242456e6fd1c162bce319553', check: validate165 },
  "containerEngine": { form: '3541b71a0c686aa81e732b0615316b520b1dab175c8a77eb90bc43ebadce2fdd', check: validate166 },
  "caps": { form: 'e36c1c6c1a2a36d91ad82a10e0df5776a91421f6b2032e132d2f2423bff0b9cd', check: validate167 },
  "maxWorkers": { form: 'f7c9255ad6a0b8410f8b75128ed13871bc3b9b6b48842c2b7a23607fda076b74', check: validate170 },
  "maxOpenPullRequests": { form: '6d892361aa31ee8d9b24f2664292e55b80ec39d415f24249d2d8cfe58d469b4d', check: validate173 },
  "maxNeedsOwner": { form: '6d892361aa31ee8d9b24f2664292e55b80ec39d415f24249d2d8cfe58d469b4d', check: validate174 },
  "mergeHours": { form: '64573b6c15a3c0ed2b379935f47f100e92d66e22ffe7de95968473db9a23610c', check: validate175 },
  "scheduleHours": { form: 'cb548d4e5187862c7e69cabe9e832ae03cec853dc2a272ddbfa924c2e89a6996', check: validate176 },
  "sessionHours": { form: 'cb548d4e5187862c7e69cabe9e832ae03cec853dc2a272ddbfa924c2e89a6996', check: validate177 },
  "watch": { form: '834e51abd3e70a3059e205588a4386ff428437041bff3cce21793a7c89b9d960', check: validate178 },
  "app": { form: 'f0aaade8dd1ad50a4e269521e5151d9388eb1c19bf060a12f5fda66fee60c3ac', check: validate179 },
  "priority": { form: '4d415d799e8d8a6fe205d517f6eb0f7e0acae5055e2f23465d4b99211d54d5d9', check: validate183 },
  "limits": { form: '1f6a8a565f0020628308c94c1a46e9a09b621dc009d0c1030beb5ac475229c59', check: validate184 },
  "watch.owners": { form: '9f7536d14edb81b27f022a9165ab1802b7c56d929c04b986bd37634f125581fa', check: validate187 },
  "watch.repos": { form: '8720ba15623cb02a7753b520017e033256e4be1fa5c65343d64e7aeeece1a90d', check: validate193 },
  "flow.select": { form: '2907e04423faa0c3c1ba120fad22faf365575ec9cf1465283251007e32c90c4d', check: validate197 },
  "flow.triggers": { form: '15e916e384119bf3423cf4f94d6ee9cbb124f9f3268ba42d31a5b5ecca7d8f46', check: validate202 },
};


const schema19 = {"enum":["here","away"]};

function validate52(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate52.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(!((data === "here") || (data === "away"))){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
validate52.errors = vErrors;
return errors === 0;
}
validate52.evaluated = {"dynamicProps":false,"dynamicItems":false};


const schema20 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"ready":{"$ref":"shared0"},"session":{"$ref":"shared0"},"needsHuman":{"$ref":"shared0"},"decision":{"$ref":"shared0"},"triage":{"$ref":"shared0"},"shape":{"$ref":"shared0"},"plan":{"$ref":"shared0"},"planAccepted":{"$ref":"shared0"},"deferred":{"$ref":"shared0"},"followUp":{"$ref":"shared0"},"removalOk":{"$ref":"shared0"},"fromBacklog":{"$ref":"shared0"},"fromMaintain":{"$ref":"shared0"},"fromImprove":{"$ref":"shared0"},"uncapped":{"$ref":"shared0"},"model":{"$ref":"shared0"},"effort":{"$ref":"shared0"},"vendor":{"$ref":"shared0"},"risk":{"$ref":"shared0"}}};
const func0 = Object.prototype.hasOwnProperty;
const pattern3 = new RegExp("^//", "u");
const schema21 = {"type":"string","pattern":"^(?![\\s-])(?!.*\\s$)[^,\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]{1,50}$"};
const pattern4 = new RegExp("^(?![\\s-])(?!.*\\s$)[^,\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]{1,50}$", "u");

function validate54(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate54.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(typeof data === "string"){
if(!pattern4.test(data)){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
else {
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
validate54.errors = vErrors;
return errors === 0;
}
validate54.evaluated = {"dynamicProps":false,"dynamicItems":false};


function validate53(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate53.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((func0.call(schema20.properties, key0)) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.ready !== undefined && func0.call(data, "ready")){
if(!(validate54(data.ready, {instancePath:instancePath+"/ready",parentData:data,parentDataProperty:"ready",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate54.errors : vErrors.concat(validate54.errors);
errors = vErrors.length;
}
}
if(data.session !== undefined && func0.call(data, "session")){
if(!(validate54(data.session, {instancePath:instancePath+"/session",parentData:data,parentDataProperty:"session",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate54.errors : vErrors.concat(validate54.errors);
errors = vErrors.length;
}
}
if(data.needsHuman !== undefined && func0.call(data, "needsHuman")){
if(!(validate54(data.needsHuman, {instancePath:instancePath+"/needsHuman",parentData:data,parentDataProperty:"needsHuman",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate54.errors : vErrors.concat(validate54.errors);
errors = vErrors.length;
}
}
if(data.decision !== undefined && func0.call(data, "decision")){
if(!(validate54(data.decision, {instancePath:instancePath+"/decision",parentData:data,parentDataProperty:"decision",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate54.errors : vErrors.concat(validate54.errors);
errors = vErrors.length;
}
}
if(data.triage !== undefined && func0.call(data, "triage")){
if(!(validate54(data.triage, {instancePath:instancePath+"/triage",parentData:data,parentDataProperty:"triage",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate54.errors : vErrors.concat(validate54.errors);
errors = vErrors.length;
}
}
if(data.shape !== undefined && func0.call(data, "shape")){
if(!(validate54(data.shape, {instancePath:instancePath+"/shape",parentData:data,parentDataProperty:"shape",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate54.errors : vErrors.concat(validate54.errors);
errors = vErrors.length;
}
}
if(data.plan !== undefined && func0.call(data, "plan")){
if(!(validate54(data.plan, {instancePath:instancePath+"/plan",parentData:data,parentDataProperty:"plan",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate54.errors : vErrors.concat(validate54.errors);
errors = vErrors.length;
}
}
if(data.planAccepted !== undefined && func0.call(data, "planAccepted")){
if(!(validate54(data.planAccepted, {instancePath:instancePath+"/planAccepted",parentData:data,parentDataProperty:"planAccepted",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate54.errors : vErrors.concat(validate54.errors);
errors = vErrors.length;
}
}
if(data.deferred !== undefined && func0.call(data, "deferred")){
if(!(validate54(data.deferred, {instancePath:instancePath+"/deferred",parentData:data,parentDataProperty:"deferred",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate54.errors : vErrors.concat(validate54.errors);
errors = vErrors.length;
}
}
if(data.followUp !== undefined && func0.call(data, "followUp")){
if(!(validate54(data.followUp, {instancePath:instancePath+"/followUp",parentData:data,parentDataProperty:"followUp",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate54.errors : vErrors.concat(validate54.errors);
errors = vErrors.length;
}
}
if(data.removalOk !== undefined && func0.call(data, "removalOk")){
if(!(validate54(data.removalOk, {instancePath:instancePath+"/removalOk",parentData:data,parentDataProperty:"removalOk",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate54.errors : vErrors.concat(validate54.errors);
errors = vErrors.length;
}
}
if(data.fromBacklog !== undefined && func0.call(data, "fromBacklog")){
if(!(validate54(data.fromBacklog, {instancePath:instancePath+"/fromBacklog",parentData:data,parentDataProperty:"fromBacklog",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate54.errors : vErrors.concat(validate54.errors);
errors = vErrors.length;
}
}
if(data.fromMaintain !== undefined && func0.call(data, "fromMaintain")){
if(!(validate54(data.fromMaintain, {instancePath:instancePath+"/fromMaintain",parentData:data,parentDataProperty:"fromMaintain",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate54.errors : vErrors.concat(validate54.errors);
errors = vErrors.length;
}
}
if(data.fromImprove !== undefined && func0.call(data, "fromImprove")){
if(!(validate54(data.fromImprove, {instancePath:instancePath+"/fromImprove",parentData:data,parentDataProperty:"fromImprove",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate54.errors : vErrors.concat(validate54.errors);
errors = vErrors.length;
}
}
if(data.uncapped !== undefined && func0.call(data, "uncapped")){
if(!(validate54(data.uncapped, {instancePath:instancePath+"/uncapped",parentData:data,parentDataProperty:"uncapped",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate54.errors : vErrors.concat(validate54.errors);
errors = vErrors.length;
}
}
if(data.model !== undefined && func0.call(data, "model")){
if(!(validate54(data.model, {instancePath:instancePath+"/model",parentData:data,parentDataProperty:"model",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate54.errors : vErrors.concat(validate54.errors);
errors = vErrors.length;
}
}
if(data.effort !== undefined && func0.call(data, "effort")){
if(!(validate54(data.effort, {instancePath:instancePath+"/effort",parentData:data,parentDataProperty:"effort",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate54.errors : vErrors.concat(validate54.errors);
errors = vErrors.length;
}
}
if(data.vendor !== undefined && func0.call(data, "vendor")){
if(!(validate54(data.vendor, {instancePath:instancePath+"/vendor",parentData:data,parentDataProperty:"vendor",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate54.errors : vErrors.concat(validate54.errors);
errors = vErrors.length;
}
}
if(data.risk !== undefined && func0.call(data, "risk")){
if(!(validate54(data.risk, {instancePath:instancePath+"/risk",parentData:data,parentDataProperty:"risk",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate54.errors : vErrors.concat(validate54.errors);
errors = vErrors.length;
}
}
}
else {
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
validate53.errors = vErrors;
return errors === 0;
}
validate53.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


const schema22 = {"type":"array","items":{"type":"string","pattern":"^[A-Za-z0-9_][A-Za-z0-9._-]*\\.ya?ml$"}};
const pattern5 = new RegExp("^[A-Za-z0-9_][A-Za-z0-9._-]*\\.ya?ml$", "u");

function validate74(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate74.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(Array.isArray(data)){
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
let data0 = data[i0];
if(typeof data0 === "string"){
if(!pattern5.test(data0)){
const err0 = {instancePath:instancePath+"/" + i0,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
else {
const err1 = {instancePath:instancePath+"/" + i0,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
}
else {
const err2 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
validate74.errors = vErrors;
return errors === 0;
}
validate74.evaluated = {"items":true,"dynamicProps":false,"dynamicItems":false};


const schema23 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"folder":{},"scripts":{"type":"boolean"},"mishaps":{"type":"boolean"},"analyze":{"type":"boolean"},"context":{"type":"boolean"},"issues":{"type":"boolean"}}};

function validate75(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate75.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((((((key0 === "folder") || (key0 === "scripts")) || (key0 === "mishaps")) || (key0 === "analyze")) || (key0 === "context")) || (key0 === "issues")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.scripts !== undefined && func0.call(data, "scripts")){
if(typeof data.scripts !== "boolean"){
const err1 = {instancePath:instancePath+"/scripts",params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
if(data.mishaps !== undefined && func0.call(data, "mishaps")){
if(typeof data.mishaps !== "boolean"){
const err2 = {instancePath:instancePath+"/mishaps",params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
if(data.analyze !== undefined && func0.call(data, "analyze")){
if(typeof data.analyze !== "boolean"){
const err3 = {instancePath:instancePath+"/analyze",params:{}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
if(data.context !== undefined && func0.call(data, "context")){
if(typeof data.context !== "boolean"){
const err4 = {instancePath:instancePath+"/context",params:{}};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
if(data.issues !== undefined && func0.call(data, "issues")){
if(typeof data.issues !== "boolean"){
const err5 = {instancePath:instancePath+"/issues",params:{}};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
}
else {
const err6 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
validate75.errors = vErrors;
return errors === 0;
}
validate75.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


const schema24 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"unusedFenceDays":{"type":"integer","minimum":1,"maximum":365}}};

function validate76(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate76.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((key0 === "unusedFenceDays") || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.unusedFenceDays !== undefined && func0.call(data, "unusedFenceDays")){
let data0 = data.unusedFenceDays;
if(!(((typeof data0 == "number") && (!(data0 % 1) && !isNaN(data0))) && (isFinite(data0)))){
const err1 = {instancePath:instancePath+"/unusedFenceDays",params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
if((typeof data0 == "number") && (isFinite(data0))){
if(data0 > 365 || isNaN(data0)){
const err2 = {instancePath:instancePath+"/unusedFenceDays",params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
if(data0 < 1 || isNaN(data0)){
const err3 = {instancePath:instancePath+"/unusedFenceDays",params:{}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
}
}
else {
const err4 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
validate76.errors = vErrors;
return errors === 0;
}
validate76.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


const schema25 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"sample":{"type":"integer","minimum":0,"maximum":100},"scorers":{"type":"array","items":{"type":"string","pattern":"[^]"},"minItems":1,"uniqueItems":true},"auto":{"type":"boolean"}}};
const pattern9 = new RegExp("[^]", "u");

function validate77(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate77.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((((key0 === "sample") || (key0 === "scorers")) || (key0 === "auto")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.sample !== undefined && func0.call(data, "sample")){
let data0 = data.sample;
if(!(((typeof data0 == "number") && (!(data0 % 1) && !isNaN(data0))) && (isFinite(data0)))){
const err1 = {instancePath:instancePath+"/sample",params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
if((typeof data0 == "number") && (isFinite(data0))){
if(data0 > 100 || isNaN(data0)){
const err2 = {instancePath:instancePath+"/sample",params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
if(data0 < 0 || isNaN(data0)){
const err3 = {instancePath:instancePath+"/sample",params:{}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
}
if(data.scorers !== undefined && func0.call(data, "scorers")){
let data1 = data.scorers;
if(Array.isArray(data1)){
if(data1.length < 1){
const err4 = {instancePath:instancePath+"/scorers",params:{}};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
const len0 = data1.length;
for(let i0=0; i0<len0; i0++){
let data2 = data1[i0];
if(typeof data2 === "string"){
if(!pattern9.test(data2)){
const err5 = {instancePath:instancePath+"/scorers/" + i0,params:{}};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
else {
const err6 = {instancePath:instancePath+"/scorers/" + i0,params:{}};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
let i1 = data1.length;
let j0;
if(i1 > 1){
const indices0 = {};
for(;i1--;){
let item0 = data1[i1];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
j0 = indices0[item0];
const err7 = {instancePath:instancePath+"/scorers",params:{}};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
break;
}
indices0[item0] = i1;
}
}
}
else {
const err8 = {instancePath:instancePath+"/scorers",params:{}};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
if(data.auto !== undefined && func0.call(data, "auto")){
if(typeof data.auto !== "boolean"){
const err9 = {instancePath:instancePath+"/auto",params:{}};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
}
}
else {
const err10 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
validate77.errors = vErrors;
return errors === 0;
}
validate77.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


const schema26 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"suites":{"type":"array","items":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$"},"minItems":1,"uniqueItems":true},"k":{"type":"integer","minimum":1,"maximum":99},"maxTokens":{"$ref":"shared1"},"auto":{"type":"boolean"},"retainTrials":{"type":"integer","minimum":0,"maximum":1000}}};
const pattern11 = new RegExp("^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$", "u");
const schema27 = {"type":"integer","minimum":1,"maximum":9007199254740991};

function validate79(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate79.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(!(((typeof data == "number") && (!(data % 1) && !isNaN(data))) && (isFinite(data)))){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if((typeof data == "number") && (isFinite(data))){
if(data > 9007199254740991 || isNaN(data)){
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
if(data < 1 || isNaN(data)){
const err2 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
validate79.errors = vErrors;
return errors === 0;
}
validate79.evaluated = {"dynamicProps":false,"dynamicItems":false};


function validate78(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate78.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((((((key0 === "suites") || (key0 === "k")) || (key0 === "maxTokens")) || (key0 === "auto")) || (key0 === "retainTrials")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.suites !== undefined && func0.call(data, "suites")){
let data0 = data.suites;
if(Array.isArray(data0)){
if(data0.length < 1){
const err1 = {instancePath:instancePath+"/suites",params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
const len0 = data0.length;
for(let i0=0; i0<len0; i0++){
let data1 = data0[i0];
if(typeof data1 === "string"){
if(!pattern11.test(data1)){
const err2 = {instancePath:instancePath+"/suites/" + i0,params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
else {
const err3 = {instancePath:instancePath+"/suites/" + i0,params:{}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
let i1 = data0.length;
let j0;
if(i1 > 1){
const indices0 = {};
for(;i1--;){
let item0 = data0[i1];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
j0 = indices0[item0];
const err4 = {instancePath:instancePath+"/suites",params:{}};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
break;
}
indices0[item0] = i1;
}
}
}
else {
const err5 = {instancePath:instancePath+"/suites",params:{}};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
if(data.k !== undefined && func0.call(data, "k")){
let data2 = data.k;
if(!(((typeof data2 == "number") && (!(data2 % 1) && !isNaN(data2))) && (isFinite(data2)))){
const err6 = {instancePath:instancePath+"/k",params:{}};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
if((typeof data2 == "number") && (isFinite(data2))){
if(data2 > 99 || isNaN(data2)){
const err7 = {instancePath:instancePath+"/k",params:{}};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
if(data2 < 1 || isNaN(data2)){
const err8 = {instancePath:instancePath+"/k",params:{}};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
}
if(data.maxTokens !== undefined && func0.call(data, "maxTokens")){
if(!(validate79(data.maxTokens, {instancePath:instancePath+"/maxTokens",parentData:data,parentDataProperty:"maxTokens",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate79.errors : vErrors.concat(validate79.errors);
errors = vErrors.length;
}
}
if(data.auto !== undefined && func0.call(data, "auto")){
if(typeof data.auto !== "boolean"){
const err9 = {instancePath:instancePath+"/auto",params:{}};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
}
if(data.retainTrials !== undefined && func0.call(data, "retainTrials")){
let data5 = data.retainTrials;
if(!(((typeof data5 == "number") && (!(data5 % 1) && !isNaN(data5))) && (isFinite(data5)))){
const err10 = {instancePath:instancePath+"/retainTrials",params:{}};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
if((typeof data5 == "number") && (isFinite(data5))){
if(data5 > 1000 || isNaN(data5)){
const err11 = {instancePath:instancePath+"/retainTrials",params:{}};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
if(data5 < 0 || isNaN(data5)){
const err12 = {instancePath:instancePath+"/retainTrials",params:{}};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
}
}
}
else {
const err13 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
validate78.errors = vErrors;
return errors === 0;
}
validate78.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


const schema28 = {"type":"boolean"};

function validate81(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate81.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(typeof data !== "boolean"){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
validate81.errors = vErrors;
return errors === 0;
}
validate81.evaluated = {"dynamicProps":false,"dynamicItems":false};


const schema29 = {"type":"string","pattern":"^(?!\\/)(?!(?:.*\\/)?\\.{1,2}(?:\\/|$))(?!.*\\/\\/)[^*?\\\\\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]+$"};
const pattern12 = new RegExp("^(?!\\/)(?!(?:.*\\/)?\\.{1,2}(?:\\/|$))(?!.*\\/\\/)[^*?\\\\\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]+$", "u");

function validate82(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate82.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(typeof data === "string"){
if(!pattern12.test(data)){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
else {
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
validate82.errors = vErrors;
return errors === 0;
}
validate82.evaluated = {"dynamicProps":false,"dynamicItems":false};


const schema30 = {"enum":["full","summary"]};

function validate83(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate83.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(!((data === "full") || (data === "summary"))){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
validate83.errors = vErrors;
return errors === 0;
}
validate83.evaluated = {"dynamicProps":false,"dynamicItems":false};


const schema31 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"target":{"enum":["off","repo"]}}};

function validate84(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate84.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((key0 === "target") || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.target !== undefined && func0.call(data, "target")){
let data0 = data.target;
if(!((data0 === "off") || (data0 === "repo"))){
const err1 = {instancePath:instancePath+"/target",params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
}
else {
const err2 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
validate84.errors = vErrors;
return errors === 0;
}
validate84.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


const schema32 = {"type":"array","items":{"$ref":"shared2"}};
const schema33 = {"type":"string","pattern":"^(?!\\/)(?!(?:.*\\/)?\\.{1,2}(?:\\/|$))(?!.*\\/\\/)[^*?\\\\\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]+$"};

function validate86(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate86.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(typeof data === "string"){
if(!pattern12.test(data)){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
else {
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
validate86.errors = vErrors;
return errors === 0;
}
validate86.evaluated = {"dynamicProps":false,"dynamicItems":false};


function validate85(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate85.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(Array.isArray(data)){
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
if(!(validate86(data[i0], {instancePath:instancePath+"/" + i0,parentData:data,parentDataProperty:i0,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate86.errors : vErrors.concat(validate86.errors);
errors = vErrors.length;
}
}
}
else {
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
validate85.errors = vErrors;
return errors === 0;
}
validate85.evaluated = {"items":true,"dynamicProps":false,"dynamicItems":false};


const schema34 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"ciPaths":{"$ref":"shared3"},"hookPaths":{"$ref":"shared3"},"gatePaths":{"$ref":"shared3"},"trustPaths":{"$ref":"shared3"},"providerPaths":{"$ref":"shared3"},"supplyChainPaths":{"$ref":"shared3"}}};
const schema35 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"allow":{"$ref":"shared4"},"block":{"$ref":"shared4"}}};
const schema36 = {"type":"array","items":{"$ref":"shared2"}};

function validate90(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate90.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(Array.isArray(data)){
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
if(!(validate86(data[i0], {instancePath:instancePath+"/" + i0,parentData:data,parentDataProperty:i0,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate86.errors : vErrors.concat(validate86.errors);
errors = vErrors.length;
}
}
}
else {
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
validate90.errors = vErrors;
return errors === 0;
}
validate90.evaluated = {"items":true,"dynamicProps":false,"dynamicItems":false};


function validate89(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate89.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((key0 === "allow") || (key0 === "block")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.allow !== undefined && func0.call(data, "allow")){
if(!(validate90(data.allow, {instancePath:instancePath+"/allow",parentData:data,parentDataProperty:"allow",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate90.errors : vErrors.concat(validate90.errors);
errors = vErrors.length;
}
}
if(data.block !== undefined && func0.call(data, "block")){
if(!(validate90(data.block, {instancePath:instancePath+"/block",parentData:data,parentDataProperty:"block",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate90.errors : vErrors.concat(validate90.errors);
errors = vErrors.length;
}
}
}
else {
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
validate89.errors = vErrors;
return errors === 0;
}
validate89.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


function validate88(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate88.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((((((key0 === "ciPaths") || (key0 === "hookPaths")) || (key0 === "gatePaths")) || (key0 === "trustPaths")) || (key0 === "providerPaths")) || (key0 === "supplyChainPaths")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.ciPaths !== undefined && func0.call(data, "ciPaths")){
if(!(validate89(data.ciPaths, {instancePath:instancePath+"/ciPaths",parentData:data,parentDataProperty:"ciPaths",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate89.errors : vErrors.concat(validate89.errors);
errors = vErrors.length;
}
}
if(data.hookPaths !== undefined && func0.call(data, "hookPaths")){
if(!(validate89(data.hookPaths, {instancePath:instancePath+"/hookPaths",parentData:data,parentDataProperty:"hookPaths",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate89.errors : vErrors.concat(validate89.errors);
errors = vErrors.length;
}
}
if(data.gatePaths !== undefined && func0.call(data, "gatePaths")){
if(!(validate89(data.gatePaths, {instancePath:instancePath+"/gatePaths",parentData:data,parentDataProperty:"gatePaths",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate89.errors : vErrors.concat(validate89.errors);
errors = vErrors.length;
}
}
if(data.trustPaths !== undefined && func0.call(data, "trustPaths")){
if(!(validate89(data.trustPaths, {instancePath:instancePath+"/trustPaths",parentData:data,parentDataProperty:"trustPaths",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate89.errors : vErrors.concat(validate89.errors);
errors = vErrors.length;
}
}
if(data.providerPaths !== undefined && func0.call(data, "providerPaths")){
if(!(validate89(data.providerPaths, {instancePath:instancePath+"/providerPaths",parentData:data,parentDataProperty:"providerPaths",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate89.errors : vErrors.concat(validate89.errors);
errors = vErrors.length;
}
}
if(data.supplyChainPaths !== undefined && func0.call(data, "supplyChainPaths")){
if(!(validate89(data.supplyChainPaths, {instancePath:instancePath+"/supplyChainPaths",parentData:data,parentDataProperty:"supplyChainPaths",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate89.errors : vErrors.concat(validate89.errors);
errors = vErrors.length;
}
}
}
else {
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
validate88.errors = vErrors;
return errors === 0;
}
validate88.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


const schema37 = {"type":"array","items":{"type":"string","pattern":"^(?!\\/)(?!.*\\/$)(?!(?:.*\\/)?\\.{1,2}(?:\\/|$))(?!.*\\/\\/)[^\\\\\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]+$"}};
const pattern17 = new RegExp("^(?!\\/)(?!.*\\/$)(?!(?:.*\\/)?\\.{1,2}(?:\\/|$))(?!.*\\/\\/)[^\\\\\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]+$", "u");

function validate100(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate100.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(Array.isArray(data)){
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
let data0 = data[i0];
if(typeof data0 === "string"){
if(!pattern17.test(data0)){
const err0 = {instancePath:instancePath+"/" + i0,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
else {
const err1 = {instancePath:instancePath+"/" + i0,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
}
else {
const err2 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
validate100.errors = vErrors;
return errors === 0;
}
validate100.evaluated = {"items":true,"dynamicProps":false,"dynamicItems":false};


const schema38 = {"type":"array","items":{"type":"string","pattern":"[^]"}};

function validate101(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate101.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(Array.isArray(data)){
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
let data0 = data[i0];
if(typeof data0 === "string"){
if(!pattern9.test(data0)){
const err0 = {instancePath:instancePath+"/" + i0,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
else {
const err1 = {instancePath:instancePath+"/" + i0,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
}
else {
const err2 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
validate101.errors = vErrors;
return errors === 0;
}
validate101.evaluated = {"items":true,"dynamicProps":false,"dynamicItems":false};


const schema39 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"logins":{"$ref":"shared5"},"fix":{"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"routine":{"type":"boolean"},"elevated":{"type":"boolean"},"critical":{"type":"boolean"}}}}};
const schema40 = {"type":"array","items":{"type":"string","pattern":"[^]"}};

function validate103(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate103.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(Array.isArray(data)){
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
let data0 = data[i0];
if(typeof data0 === "string"){
if(!pattern9.test(data0)){
const err0 = {instancePath:instancePath+"/" + i0,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
else {
const err1 = {instancePath:instancePath+"/" + i0,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
}
else {
const err2 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
validate103.errors = vErrors;
return errors === 0;
}
validate103.evaluated = {"items":true,"dynamicProps":false,"dynamicItems":false};


function validate102(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate102.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((key0 === "logins") || (key0 === "fix")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.logins !== undefined && func0.call(data, "logins")){
if(!(validate103(data.logins, {instancePath:instancePath+"/logins",parentData:data,parentDataProperty:"logins",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate103.errors : vErrors.concat(validate103.errors);
errors = vErrors.length;
}
}
if(data.fix !== undefined && func0.call(data, "fix")){
let data1 = data.fix;
if(data1 && typeof data1 == "object" && !Array.isArray(data1)){
for(const key1 of Object.keys(data1)){
if(!((((key1 === "routine") || (key1 === "elevated")) || (key1 === "critical")) || (pattern3.test(key1)))){
const err1 = {instancePath:instancePath+"/fix",params:{additionalProperty: key1}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
if(data1.routine !== undefined && func0.call(data1, "routine")){
if(typeof data1.routine !== "boolean"){
const err2 = {instancePath:instancePath+"/fix/routine",params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
if(data1.elevated !== undefined && func0.call(data1, "elevated")){
if(typeof data1.elevated !== "boolean"){
const err3 = {instancePath:instancePath+"/fix/elevated",params:{}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
if(data1.critical !== undefined && func0.call(data1, "critical")){
if(typeof data1.critical !== "boolean"){
const err4 = {instancePath:instancePath+"/fix/critical",params:{}};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
}
else {
const err5 = {instancePath:instancePath+"/fix",params:{}};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
}
else {
const err6 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
validate102.errors = vErrors;
return errors === 0;
}
validate102.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


const schema41 = {"type":"boolean"};

function validate105(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate105.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(typeof data !== "boolean"){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
validate105.errors = vErrors;
return errors === 0;
}
validate105.evaluated = {"dynamicProps":false,"dynamicItems":false};


const schema42 = {"type":"boolean"};

function validate106(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate106.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(typeof data !== "boolean"){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
validate106.errors = vErrors;
return errors === 0;
}
validate106.evaluated = {"dynamicProps":false,"dynamicItems":false};


const schema43 = {"type":"integer","minimum":0,"maximum":365};

function validate107(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate107.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(!(((typeof data == "number") && (!(data % 1) && !isNaN(data))) && (isFinite(data)))){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if((typeof data == "number") && (isFinite(data))){
if(data > 365 || isNaN(data)){
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
if(data < 0 || isNaN(data)){
const err2 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
validate107.errors = vErrors;
return errors === 0;
}
validate107.evaluated = {"dynamicProps":false,"dynamicItems":false};


const schema44 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"gates":{"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"routine":{"$ref":"shared6"},"elevated":{"$ref":"shared6"},"critical":{"$ref":"shared6"}}},"followUps":{"type":"integer","minimum":0,"maximum":10},"recheckShare":{"type":"number","minimum":0,"maximum":1},"points":{},"default":{"enum":["builtin/build","builtin/plain","builtin/shape"]},"select":{},"triggers":{},"batch":{"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"enabled":{"type":"boolean"},"flow":{},"issues":{"type":"integer","minimum":2,"maximum":20},"softFiles":{"$ref":"shared7"},"hardFiles":{"$ref":"shared7"}}}}};
const schema45 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"review":{"type":"integer","minimum":0,"maximum":1},"fixRounds":{"type":"integer","minimum":0,"maximum":5},"recheck":{"enum":["never","blocking","always"]},"spec":{"type":"boolean"},"securityReview":{"type":"boolean"}}};

function validate109(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate109.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((((((key0 === "review") || (key0 === "fixRounds")) || (key0 === "recheck")) || (key0 === "spec")) || (key0 === "securityReview")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.review !== undefined && func0.call(data, "review")){
let data0 = data.review;
if(!(((typeof data0 == "number") && (!(data0 % 1) && !isNaN(data0))) && (isFinite(data0)))){
const err1 = {instancePath:instancePath+"/review",params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
if((typeof data0 == "number") && (isFinite(data0))){
if(data0 > 1 || isNaN(data0)){
const err2 = {instancePath:instancePath+"/review",params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
if(data0 < 0 || isNaN(data0)){
const err3 = {instancePath:instancePath+"/review",params:{}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
}
if(data.fixRounds !== undefined && func0.call(data, "fixRounds")){
let data1 = data.fixRounds;
if(!(((typeof data1 == "number") && (!(data1 % 1) && !isNaN(data1))) && (isFinite(data1)))){
const err4 = {instancePath:instancePath+"/fixRounds",params:{}};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
if((typeof data1 == "number") && (isFinite(data1))){
if(data1 > 5 || isNaN(data1)){
const err5 = {instancePath:instancePath+"/fixRounds",params:{}};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
if(data1 < 0 || isNaN(data1)){
const err6 = {instancePath:instancePath+"/fixRounds",params:{}};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
}
if(data.recheck !== undefined && func0.call(data, "recheck")){
let data2 = data.recheck;
if(!(((data2 === "never") || (data2 === "blocking")) || (data2 === "always"))){
const err7 = {instancePath:instancePath+"/recheck",params:{}};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
if(data.spec !== undefined && func0.call(data, "spec")){
if(typeof data.spec !== "boolean"){
const err8 = {instancePath:instancePath+"/spec",params:{}};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
if(data.securityReview !== undefined && func0.call(data, "securityReview")){
if(typeof data.securityReview !== "boolean"){
const err9 = {instancePath:instancePath+"/securityReview",params:{}};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
}
}
else {
const err10 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
validate109.errors = vErrors;
return errors === 0;
}
validate109.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};

const schema46 = {"type":"integer","minimum":1,"maximum":1000};

function validate113(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate113.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(!(((typeof data == "number") && (!(data % 1) && !isNaN(data))) && (isFinite(data)))){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if((typeof data == "number") && (isFinite(data))){
if(data > 1000 || isNaN(data)){
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
if(data < 1 || isNaN(data)){
const err2 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
validate113.errors = vErrors;
return errors === 0;
}
validate113.evaluated = {"dynamicProps":false,"dynamicItems":false};


function validate108(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate108.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((((((((key0 === "gates") || (key0 === "followUps")) || (key0 === "recheckShare")) || (key0 === "points")) || (key0 === "default")) || (key0 === "select")) || (key0 === "triggers")) || (key0 === "batch")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.gates !== undefined && func0.call(data, "gates")){
let data0 = data.gates;
if(data0 && typeof data0 == "object" && !Array.isArray(data0)){
for(const key1 of Object.keys(data0)){
if(!((((key1 === "routine") || (key1 === "elevated")) || (key1 === "critical")) || (pattern3.test(key1)))){
const err1 = {instancePath:instancePath+"/gates",params:{additionalProperty: key1}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
if(data0.routine !== undefined && func0.call(data0, "routine")){
if(!(validate109(data0.routine, {instancePath:instancePath+"/gates/routine",parentData:data0,parentDataProperty:"routine",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate109.errors : vErrors.concat(validate109.errors);
errors = vErrors.length;
}
}
if(data0.elevated !== undefined && func0.call(data0, "elevated")){
if(!(validate109(data0.elevated, {instancePath:instancePath+"/gates/elevated",parentData:data0,parentDataProperty:"elevated",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate109.errors : vErrors.concat(validate109.errors);
errors = vErrors.length;
}
}
if(data0.critical !== undefined && func0.call(data0, "critical")){
if(!(validate109(data0.critical, {instancePath:instancePath+"/gates/critical",parentData:data0,parentDataProperty:"critical",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate109.errors : vErrors.concat(validate109.errors);
errors = vErrors.length;
}
}
}
else {
const err2 = {instancePath:instancePath+"/gates",params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
if(data.followUps !== undefined && func0.call(data, "followUps")){
let data4 = data.followUps;
if(!(((typeof data4 == "number") && (!(data4 % 1) && !isNaN(data4))) && (isFinite(data4)))){
const err3 = {instancePath:instancePath+"/followUps",params:{}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
if((typeof data4 == "number") && (isFinite(data4))){
if(data4 > 10 || isNaN(data4)){
const err4 = {instancePath:instancePath+"/followUps",params:{}};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
if(data4 < 0 || isNaN(data4)){
const err5 = {instancePath:instancePath+"/followUps",params:{}};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
}
if(data.recheckShare !== undefined && func0.call(data, "recheckShare")){
let data5 = data.recheckShare;
if((typeof data5 == "number") && (isFinite(data5))){
if(data5 > 1 || isNaN(data5)){
const err6 = {instancePath:instancePath+"/recheckShare",params:{}};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
if(data5 < 0 || isNaN(data5)){
const err7 = {instancePath:instancePath+"/recheckShare",params:{}};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
else {
const err8 = {instancePath:instancePath+"/recheckShare",params:{}};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
if(data.default !== undefined && func0.call(data, "default")){
let data6 = data.default;
if(!(((data6 === "builtin/build") || (data6 === "builtin/plain")) || (data6 === "builtin/shape"))){
const err9 = {instancePath:instancePath+"/default",params:{}};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
}
if(data.batch !== undefined && func0.call(data, "batch")){
let data7 = data.batch;
if(data7 && typeof data7 == "object" && !Array.isArray(data7)){
for(const key2 of Object.keys(data7)){
if(!((((((key2 === "enabled") || (key2 === "flow")) || (key2 === "issues")) || (key2 === "softFiles")) || (key2 === "hardFiles")) || (pattern3.test(key2)))){
const err10 = {instancePath:instancePath+"/batch",params:{additionalProperty: key2}};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
}
if(data7.enabled !== undefined && func0.call(data7, "enabled")){
if(typeof data7.enabled !== "boolean"){
const err11 = {instancePath:instancePath+"/batch/enabled",params:{}};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
}
if(data7.issues !== undefined && func0.call(data7, "issues")){
let data9 = data7.issues;
if(!(((typeof data9 == "number") && (!(data9 % 1) && !isNaN(data9))) && (isFinite(data9)))){
const err12 = {instancePath:instancePath+"/batch/issues",params:{}};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
if((typeof data9 == "number") && (isFinite(data9))){
if(data9 > 20 || isNaN(data9)){
const err13 = {instancePath:instancePath+"/batch/issues",params:{}};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
if(data9 < 2 || isNaN(data9)){
const err14 = {instancePath:instancePath+"/batch/issues",params:{}};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
}
}
if(data7.softFiles !== undefined && func0.call(data7, "softFiles")){
if(!(validate113(data7.softFiles, {instancePath:instancePath+"/batch/softFiles",parentData:data7,parentDataProperty:"softFiles",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate113.errors : vErrors.concat(validate113.errors);
errors = vErrors.length;
}
}
if(data7.hardFiles !== undefined && func0.call(data7, "hardFiles")){
if(!(validate113(data7.hardFiles, {instancePath:instancePath+"/batch/hardFiles",parentData:data7,parentDataProperty:"hardFiles",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate113.errors : vErrors.concat(validate113.errors);
errors = vErrors.length;
}
}
}
else {
const err15 = {instancePath:instancePath+"/batch",params:{}};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
}
}
}
else {
const err16 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err16];
}
else {
vErrors.push(err16);
}
errors++;
}
validate108.errors = vErrors;
return errors === 0;
}
validate108.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


const schema47 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"minutes":{"type":"integer","minimum":1,"maximum":1440}}};

function validate116(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate116.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((key0 === "minutes") || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.minutes !== undefined && func0.call(data, "minutes")){
let data0 = data.minutes;
if(!(((typeof data0 == "number") && (!(data0 % 1) && !isNaN(data0))) && (isFinite(data0)))){
const err1 = {instancePath:instancePath+"/minutes",params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
if((typeof data0 == "number") && (isFinite(data0))){
if(data0 > 1440 || isNaN(data0)){
const err2 = {instancePath:instancePath+"/minutes",params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
if(data0 < 1 || isNaN(data0)){
const err3 = {instancePath:instancePath+"/minutes",params:{}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
}
}
else {
const err4 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
validate116.errors = vErrors;
return errors === 0;
}
validate116.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


const schema48 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"repository":{"enum":["github","gitlab","gitea","forgejo","azure"]},"issues":{"$ref":"shared8"},"issueMap":{"type":"object","additionalProperties":false,"patternProperties":{"^//":{},"^(?:[A-Za-z0-9][A-Za-z0-9_-]{0,99}|(?!.*\\.[Gg][Ii][Tt](?:#|$))[A-Za-z0-9_][A-Za-z0-9._-]*(?:\\/(?!\\.\\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,2})$":{"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"issues":{"$ref":"shared8"},"repo":{"type":"string","pattern":"^(?!.*\\.[Gg][Ii][Tt](?:#|$))[A-Za-z0-9_][A-Za-z0-9._-]*(?:\\/(?!\\.\\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,2}$"}},"required":["issues","repo"]}}}}};
const pattern29 = new RegExp("^(?:[A-Za-z0-9][A-Za-z0-9_-]{0,99}|(?!.*\\.[Gg][Ii][Tt](?:#|$))[A-Za-z0-9_][A-Za-z0-9._-]*(?:\\/(?!\\.\\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,2})$", "u");
const pattern33 = new RegExp("^(?!.*\\.[Gg][Ii][Tt](?:#|$))[A-Za-z0-9_][A-Za-z0-9._-]*(?:\\/(?!\\.\\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,2}$", "u");
const schema49 = {"enum":["github","linear","jira","gitlab","gitea","forgejo","azure"]};

function validate118(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate118.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(!(((((((data === "github") || (data === "linear")) || (data === "jira")) || (data === "gitlab")) || (data === "gitea")) || (data === "forgejo")) || (data === "azure"))){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
validate118.errors = vErrors;
return errors === 0;
}
validate118.evaluated = {"dynamicProps":false,"dynamicItems":false};


function validate117(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate117.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((((key0 === "repository") || (key0 === "issues")) || (key0 === "issueMap")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.repository !== undefined && func0.call(data, "repository")){
let data0 = data.repository;
if(!(((((data0 === "github") || (data0 === "gitlab")) || (data0 === "gitea")) || (data0 === "forgejo")) || (data0 === "azure"))){
const err1 = {instancePath:instancePath+"/repository",params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
if(data.issues !== undefined && func0.call(data, "issues")){
if(!(validate118(data.issues, {instancePath:instancePath+"/issues",parentData:data,parentDataProperty:"issues",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate118.errors : vErrors.concat(validate118.errors);
errors = vErrors.length;
}
}
if(data.issueMap !== undefined && func0.call(data, "issueMap")){
let data2 = data.issueMap;
if(data2 && typeof data2 == "object" && !Array.isArray(data2)){
for(const key1 of Object.keys(data2)){
if(!((pattern3.test(key1)) || (pattern29.test(key1)))){
const err2 = {instancePath:instancePath+"/issueMap",params:{additionalProperty: key1}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
for(const key3 of Object.keys(data2)){
if(pattern29.test(key3)){
let data3 = data2[key3];
if(data3 && typeof data3 == "object" && !Array.isArray(data3)){
if((data3.issues === undefined) || (!(func0.call(data3, "issues")))){
const err3 = {instancePath:instancePath+"/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),params:{missingProperty: "issues"}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
if((data3.repo === undefined) || (!(func0.call(data3, "repo")))){
const err4 = {instancePath:instancePath+"/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),params:{missingProperty: "repo"}};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
for(const key4 of Object.keys(data3)){
if(!(((key4 === "issues") || (key4 === "repo")) || (pattern3.test(key4)))){
const err5 = {instancePath:instancePath+"/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),params:{additionalProperty: key4}};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
if(data3.issues !== undefined && func0.call(data3, "issues")){
if(!(validate118(data3.issues, {instancePath:instancePath+"/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/issues",parentData:data3,parentDataProperty:"issues",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate118.errors : vErrors.concat(validate118.errors);
errors = vErrors.length;
}
}
if(data3.repo !== undefined && func0.call(data3, "repo")){
let data5 = data3.repo;
if(typeof data5 === "string"){
if(!pattern33.test(data5)){
const err6 = {instancePath:instancePath+"/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/repo",params:{}};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
else {
const err7 = {instancePath:instancePath+"/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/repo",params:{}};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
}
else {
const err8 = {instancePath:instancePath+"/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),params:{}};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
}
}
else {
const err9 = {instancePath:instancePath+"/issueMap",params:{}};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
}
}
else {
const err10 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
validate117.errors = vErrors;
return errors === 0;
}
validate117.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


const schema50 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"enabled":{"type":"boolean"},"fix":{"type":"boolean"}}};

function validate121(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate121.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((key0 === "enabled") || (key0 === "fix")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.enabled !== undefined && func0.call(data, "enabled")){
if(typeof data.enabled !== "boolean"){
const err1 = {instancePath:instancePath+"/enabled",params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
if(data.fix !== undefined && func0.call(data, "fix")){
if(typeof data.fix !== "boolean"){
const err2 = {instancePath:instancePath+"/fix",params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
}
else {
const err3 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
validate121.errors = vErrors;
return errors === 0;
}
validate121.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


const schema51 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"ntfy":{},"heartbeat":{},"command":{"$ref":"shared9"},"providers":{"type":"array","uniqueItems":true,"items":{"type":"string","pattern":"^(?!(?:con|nul|aux|prn|com[1-9]|lpt[1-9])\\/)[a-z][a-z0-9-]{0,62}[a-z0-9]\\/(?:[a-z][a-z0-9-]{0,62}[a-z0-9]|[a-z])$"}}}};
const pattern38 = new RegExp("^(?!(?:con|nul|aux|prn|com[1-9]|lpt[1-9])\\/)[a-z][a-z0-9-]{0,62}[a-z0-9]\\/(?:[a-z][a-z0-9-]{0,62}[a-z0-9]|[a-z])$", "u");
const schema52 = {"type":"array","minItems":1,"prefixItems":[{"type":"string","pattern":"^\\/"}],"items":{"type":"string","pattern":"[^]"}};
const pattern36 = new RegExp("^\\/", "u");

function validate123(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate123.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(Array.isArray(data)){
if(data.length < 1){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
const len0 = data.length;
if(len0 > 0){
let data0 = data[0];
if(typeof data0 === "string"){
if(!pattern36.test(data0)){
const err1 = {instancePath:instancePath+"/0",params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
else {
const err2 = {instancePath:instancePath+"/0",params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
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
if(!pattern9.test(data1)){
const err3 = {instancePath:instancePath+"/" + i0,params:{}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
else {
const err4 = {instancePath:instancePath+"/" + i0,params:{}};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
var valid1 = _errs3 === errors;
}
}
}
else {
const err5 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
validate123.errors = vErrors;
return errors === 0;
}
validate123.evaluated = {"items":true,"dynamicProps":false,"dynamicItems":false};


function validate122(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate122.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((((key0 === "ntfy") || (key0 === "heartbeat")) || (key0 === "command")) || (key0 === "providers")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.command !== undefined && func0.call(data, "command")){
if(!(validate123(data.command, {instancePath:instancePath+"/command",parentData:data,parentDataProperty:"command",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate123.errors : vErrors.concat(validate123.errors);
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
if(!pattern38.test(data2)){
const err1 = {instancePath:instancePath+"/providers/" + i0,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
else {
const err2 = {instancePath:instancePath+"/providers/" + i0,params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
let i1 = data1.length;
let j0;
if(i1 > 1){
const indices0 = {};
for(;i1--;){
let item0 = data1[i1];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
j0 = indices0[item0];
const err3 = {instancePath:instancePath+"/providers",params:{}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
break;
}
indices0[item0] = i1;
}
}
}
else {
const err4 = {instancePath:instancePath+"/providers",params:{}};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
}
else {
const err5 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
validate122.errors = vErrors;
return errors === 0;
}
validate122.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


const schema53 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"claude":{"anyOf":[{"enum":["cswap","signed-in"]},{"$ref":"shared10"}]},"codex":{"$ref":"shared11"},"antigravity":{"$ref":"shared11"},"opencode":{"$ref":"shared11"}}};
const schema54 = {"type":"string","pattern":"^(?!(?:con|nul|aux|prn|com[1-9]|lpt[1-9])\\/)[a-z][a-z0-9-]{0,62}[a-z0-9]\\/(?:[a-z][a-z0-9-]{0,62}[a-z0-9]|[a-z])$"};

function validate126(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate126.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(typeof data === "string"){
if(!pattern38.test(data)){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
else {
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
validate126.errors = vErrors;
return errors === 0;
}
validate126.evaluated = {"dynamicProps":false,"dynamicItems":false};

const schema55 = {"anyOf":[{"enum":["signed-in"]},{"$ref":"shared10"}]};

function validate128(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate128.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
const _errs0 = errors;
let valid0 = false;
const _errs1 = errors;
if(!(data === "signed-in")){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
var _valid0 = _errs1 === errors;
valid0 = valid0 || _valid0;
const _errs2 = errors;
if(!(validate126(data, {instancePath,parentData,parentDataProperty,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate126.errors : vErrors.concat(validate126.errors);
errors = vErrors.length;
}
var _valid0 = _errs2 === errors;
valid0 = valid0 || _valid0;
if(!valid0){
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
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
validate128.errors = vErrors;
return errors === 0;
}
validate128.evaluated = {"dynamicProps":false,"dynamicItems":false};


function validate125(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate125.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((((key0 === "claude") || (key0 === "codex")) || (key0 === "antigravity")) || (key0 === "opencode")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.claude !== undefined && func0.call(data, "claude")){
let data0 = data.claude;
const _errs3 = errors;
let valid1 = false;
const _errs4 = errors;
if(!((data0 === "cswap") || (data0 === "signed-in"))){
const err1 = {instancePath:instancePath+"/claude",params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
var _valid0 = _errs4 === errors;
valid1 = valid1 || _valid0;
const _errs5 = errors;
if(!(validate126(data0, {instancePath:instancePath+"/claude",parentData:data,parentDataProperty:"claude",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate126.errors : vErrors.concat(validate126.errors);
errors = vErrors.length;
}
var _valid0 = _errs5 === errors;
valid1 = valid1 || _valid0;
if(!valid1){
const err2 = {instancePath:instancePath+"/claude",params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
else {
errors = _errs3;
if(vErrors !== null){
if(_errs3){
vErrors.length = _errs3;
}
else {
vErrors = null;
}
}
}
}
if(data.codex !== undefined && func0.call(data, "codex")){
if(!(validate128(data.codex, {instancePath:instancePath+"/codex",parentData:data,parentDataProperty:"codex",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate128.errors : vErrors.concat(validate128.errors);
errors = vErrors.length;
}
}
if(data.antigravity !== undefined && func0.call(data, "antigravity")){
if(!(validate128(data.antigravity, {instancePath:instancePath+"/antigravity",parentData:data,parentDataProperty:"antigravity",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate128.errors : vErrors.concat(validate128.errors);
errors = vErrors.length;
}
}
if(data.opencode !== undefined && func0.call(data, "opencode")){
if(!(validate128(data.opencode, {instancePath:instancePath+"/opencode",parentData:data,parentDataProperty:"opencode",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate128.errors : vErrors.concat(validate128.errors);
errors = vErrors.length;
}
}
}
else {
const err3 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
validate125.errors = vErrors;
return errors === 0;
}
validate125.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


const schema56 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"lines":{"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"claude":{"$ref":"shared12"},"codex":{"$ref":"shared12"},"antigravity":{"$ref":"shared12"},"opencode":{"$ref":"shared12"}}}}};
const schema57 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"fiveHour":{"$ref":"shared13"},"weekly":{"$ref":"shared13"}}};
const schema58 = {"type":"number","minimum":1,"maximum":100};

function validate135(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate135.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if((typeof data == "number") && (isFinite(data))){
if(data > 100 || isNaN(data)){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if(data < 1 || isNaN(data)){
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
else {
const err2 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
validate135.errors = vErrors;
return errors === 0;
}
validate135.evaluated = {"dynamicProps":false,"dynamicItems":false};


function validate134(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate134.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((key0 === "fiveHour") || (key0 === "weekly")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.fiveHour !== undefined && func0.call(data, "fiveHour")){
if(!(validate135(data.fiveHour, {instancePath:instancePath+"/fiveHour",parentData:data,parentDataProperty:"fiveHour",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate135.errors : vErrors.concat(validate135.errors);
errors = vErrors.length;
}
}
if(data.weekly !== undefined && func0.call(data, "weekly")){
if(!(validate135(data.weekly, {instancePath:instancePath+"/weekly",parentData:data,parentDataProperty:"weekly",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate135.errors : vErrors.concat(validate135.errors);
errors = vErrors.length;
}
}
}
else {
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
validate134.errors = vErrors;
return errors === 0;
}
validate134.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


function validate133(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate133.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((key0 === "lines") || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.lines !== undefined && func0.call(data, "lines")){
let data0 = data.lines;
if(data0 && typeof data0 == "object" && !Array.isArray(data0)){
for(const key1 of Object.keys(data0)){
if(!(((((key1 === "claude") || (key1 === "codex")) || (key1 === "antigravity")) || (key1 === "opencode")) || (pattern3.test(key1)))){
const err1 = {instancePath:instancePath+"/lines",params:{additionalProperty: key1}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
if(data0.claude !== undefined && func0.call(data0, "claude")){
if(!(validate134(data0.claude, {instancePath:instancePath+"/lines/claude",parentData:data0,parentDataProperty:"claude",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate134.errors : vErrors.concat(validate134.errors);
errors = vErrors.length;
}
}
if(data0.codex !== undefined && func0.call(data0, "codex")){
if(!(validate134(data0.codex, {instancePath:instancePath+"/lines/codex",parentData:data0,parentDataProperty:"codex",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate134.errors : vErrors.concat(validate134.errors);
errors = vErrors.length;
}
}
if(data0.antigravity !== undefined && func0.call(data0, "antigravity")){
if(!(validate134(data0.antigravity, {instancePath:instancePath+"/lines/antigravity",parentData:data0,parentDataProperty:"antigravity",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate134.errors : vErrors.concat(validate134.errors);
errors = vErrors.length;
}
}
if(data0.opencode !== undefined && func0.call(data0, "opencode")){
if(!(validate134(data0.opencode, {instancePath:instancePath+"/lines/opencode",parentData:data0,parentDataProperty:"opencode",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate134.errors : vErrors.concat(validate134.errors);
errors = vErrors.length;
}
}
}
else {
const err2 = {instancePath:instancePath+"/lines",params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
}
else {
const err3 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
validate133.errors = vErrors;
return errors === 0;
}
validate133.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


const schema59 = {"enum":["claude","codex","antigravity"]};

function validate142(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate142.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(!(((data === "claude") || (data === "codex")) || (data === "antigravity"))){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
validate142.errors = vErrors;
return errors === 0;
}
validate142.evaluated = {"dynamicProps":false,"dynamicItems":false};


const schema60 = {"enum":["default","acceptEdits","auto","dontAsk","bypassPermissions"]};

function validate143(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate143.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(!(((((data === "default") || (data === "acceptEdits")) || (data === "auto")) || (data === "dontAsk")) || (data === "bypassPermissions"))){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
validate143.errors = vErrors;
return errors === 0;
}
validate143.evaluated = {"dynamicProps":false,"dynamicItems":false};


const schema61 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"tokens":{"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"github":{"anyOf":[{"$ref":"shared14"},{"type":"object","additionalProperties":false,"required":["app"],"properties":{"app":{"type":"object","additionalProperties":false,"required":["client","key"],"properties":{"client":{"type":"string","pattern":"^Iv[0-9A-Za-z.]{2,64}$"},"key":{"$ref":"shared14"}}}}}]},"gitlab":{"$ref":"shared14"},"gitea":{"$ref":"shared14"},"forgejo":{"$ref":"shared14"},"azure":{"$ref":"shared14"},"linear":{"$ref":"shared14"},"jira":{"$ref":"shared14"}}},"signingKey":{"$ref":"shared14"},"claudeToken":{"$ref":"shared14"},"codexToken":{"$ref":"shared14"},"antigravityToken":{"$ref":"shared14"}}};
const pattern47 = new RegExp("^Iv[0-9A-Za-z.]{2,64}$", "u");
const schema62 = {"anyOf":[{"type":"object","additionalProperties":false,"required":["file"],"properties":{"file":{"type":"string","pattern":"^\\/"}}},{"type":"object","additionalProperties":false,"required":["command"],"properties":{"command":{"$ref":"shared9"}}}]};

function validate145(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate145.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
const _errs0 = errors;
let valid0 = false;
const _errs1 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if((data.file === undefined) || (!(func0.call(data, "file")))){
const err0 = {instancePath,params:{missingProperty: "file"}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
for(const key0 of Object.keys(data)){
if(!(key0 === "file")){
const err1 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
if(data.file !== undefined && func0.call(data, "file")){
let data0 = data.file;
if(typeof data0 === "string"){
if(!pattern36.test(data0)){
const err2 = {instancePath:instancePath+"/file",params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
else {
const err3 = {instancePath:instancePath+"/file",params:{}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
}
else {
const err4 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
var _valid0 = _errs1 === errors;
valid0 = valid0 || _valid0;
if(_valid0){
var props0 = true;
}
const _errs6 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if((data.command === undefined) || (!(func0.call(data, "command")))){
const err5 = {instancePath,params:{missingProperty: "command"}};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
for(const key1 of Object.keys(data)){
if(!(key1 === "command")){
const err6 = {instancePath,params:{additionalProperty: key1}};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
if(data.command !== undefined && func0.call(data, "command")){
if(!(validate123(data.command, {instancePath:instancePath+"/command",parentData:data,parentDataProperty:"command",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate123.errors : vErrors.concat(validate123.errors);
errors = vErrors.length;
}
}
}
else {
const err7 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
var _valid0 = _errs6 === errors;
valid0 = valid0 || _valid0;
if(_valid0){
if(props0 !== true){
props0 = true;
}
}
if(!valid0){
const err8 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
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
validate145.errors = vErrors;
evaluated0.props = props0;
return errors === 0;
}
validate145.evaluated = {"dynamicProps":true,"dynamicItems":false};


function validate144(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate144.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((((((key0 === "tokens") || (key0 === "signingKey")) || (key0 === "claudeToken")) || (key0 === "codexToken")) || (key0 === "antigravityToken")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.tokens !== undefined && func0.call(data, "tokens")){
let data0 = data.tokens;
if(data0 && typeof data0 == "object" && !Array.isArray(data0)){
for(const key1 of Object.keys(data0)){
if(!((((((((key1 === "github") || (key1 === "gitlab")) || (key1 === "gitea")) || (key1 === "forgejo")) || (key1 === "azure")) || (key1 === "linear")) || (key1 === "jira")) || (pattern3.test(key1)))){
const err1 = {instancePath:instancePath+"/tokens",params:{additionalProperty: key1}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
if(data0.github !== undefined && func0.call(data0, "github")){
let data1 = data0.github;
const _errs6 = errors;
let valid2 = false;
const _errs7 = errors;
if(!(validate145(data1, {instancePath:instancePath+"/tokens/github",parentData:data0,parentDataProperty:"github",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate145.errors : vErrors.concat(validate145.errors);
errors = vErrors.length;
}
else {
var props0 = validate145.evaluated.props;
}
var _valid0 = _errs7 === errors;
valid2 = valid2 || _valid0;
const _errs8 = errors;
if(data1 && typeof data1 == "object" && !Array.isArray(data1)){
if((data1.app === undefined) || (!(func0.call(data1, "app")))){
const err2 = {instancePath:instancePath+"/tokens/github",params:{missingProperty: "app"}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
for(const key2 of Object.keys(data1)){
if(!(key2 === "app")){
const err3 = {instancePath:instancePath+"/tokens/github",params:{additionalProperty: key2}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
if(data1.app !== undefined && func0.call(data1, "app")){
let data2 = data1.app;
if(data2 && typeof data2 == "object" && !Array.isArray(data2)){
if((data2.client === undefined) || (!(func0.call(data2, "client")))){
const err4 = {instancePath:instancePath+"/tokens/github/app",params:{missingProperty: "client"}};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
if((data2.key === undefined) || (!(func0.call(data2, "key")))){
const err5 = {instancePath:instancePath+"/tokens/github/app",params:{missingProperty: "key"}};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
for(const key3 of Object.keys(data2)){
if(!((key3 === "client") || (key3 === "key"))){
const err6 = {instancePath:instancePath+"/tokens/github/app",params:{additionalProperty: key3}};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
if(data2.client !== undefined && func0.call(data2, "client")){
let data3 = data2.client;
if(typeof data3 === "string"){
if(!pattern47.test(data3)){
const err7 = {instancePath:instancePath+"/tokens/github/app/client",params:{}};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
else {
const err8 = {instancePath:instancePath+"/tokens/github/app/client",params:{}};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
if(data2.key !== undefined && func0.call(data2, "key")){
if(!(validate145(data2.key, {instancePath:instancePath+"/tokens/github/app/key",parentData:data2,parentDataProperty:"key",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate145.errors : vErrors.concat(validate145.errors);
errors = vErrors.length;
}
}
}
else {
const err9 = {instancePath:instancePath+"/tokens/github/app",params:{}};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
}
}
else {
const err10 = {instancePath:instancePath+"/tokens/github",params:{}};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
var _valid0 = _errs8 === errors;
valid2 = valid2 || _valid0;
if(_valid0){
if(props0 !== true){
props0 = true;
}
}
if(!valid2){
const err11 = {instancePath:instancePath+"/tokens/github",params:{}};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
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
if(!(validate145(data0.gitlab, {instancePath:instancePath+"/tokens/gitlab",parentData:data0,parentDataProperty:"gitlab",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate145.errors : vErrors.concat(validate145.errors);
errors = vErrors.length;
}
}
if(data0.gitea !== undefined && func0.call(data0, "gitea")){
if(!(validate145(data0.gitea, {instancePath:instancePath+"/tokens/gitea",parentData:data0,parentDataProperty:"gitea",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate145.errors : vErrors.concat(validate145.errors);
errors = vErrors.length;
}
}
if(data0.forgejo !== undefined && func0.call(data0, "forgejo")){
if(!(validate145(data0.forgejo, {instancePath:instancePath+"/tokens/forgejo",parentData:data0,parentDataProperty:"forgejo",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate145.errors : vErrors.concat(validate145.errors);
errors = vErrors.length;
}
}
if(data0.azure !== undefined && func0.call(data0, "azure")){
if(!(validate145(data0.azure, {instancePath:instancePath+"/tokens/azure",parentData:data0,parentDataProperty:"azure",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate145.errors : vErrors.concat(validate145.errors);
errors = vErrors.length;
}
}
if(data0.linear !== undefined && func0.call(data0, "linear")){
if(!(validate145(data0.linear, {instancePath:instancePath+"/tokens/linear",parentData:data0,parentDataProperty:"linear",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate145.errors : vErrors.concat(validate145.errors);
errors = vErrors.length;
}
}
if(data0.jira !== undefined && func0.call(data0, "jira")){
if(!(validate145(data0.jira, {instancePath:instancePath+"/tokens/jira",parentData:data0,parentDataProperty:"jira",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate145.errors : vErrors.concat(validate145.errors);
errors = vErrors.length;
}
}
}
else {
const err12 = {instancePath:instancePath+"/tokens",params:{}};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
}
if(data.signingKey !== undefined && func0.call(data, "signingKey")){
if(!(validate145(data.signingKey, {instancePath:instancePath+"/signingKey",parentData:data,parentDataProperty:"signingKey",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate145.errors : vErrors.concat(validate145.errors);
errors = vErrors.length;
}
}
if(data.claudeToken !== undefined && func0.call(data, "claudeToken")){
if(!(validate145(data.claudeToken, {instancePath:instancePath+"/claudeToken",parentData:data,parentDataProperty:"claudeToken",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate145.errors : vErrors.concat(validate145.errors);
errors = vErrors.length;
}
}
if(data.codexToken !== undefined && func0.call(data, "codexToken")){
if(!(validate145(data.codexToken, {instancePath:instancePath+"/codexToken",parentData:data,parentDataProperty:"codexToken",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate145.errors : vErrors.concat(validate145.errors);
errors = vErrors.length;
}
}
if(data.antigravityToken !== undefined && func0.call(data, "antigravityToken")){
if(!(validate145(data.antigravityToken, {instancePath:instancePath+"/antigravityToken",parentData:data,parentDataProperty:"antigravityToken",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate145.errors : vErrors.concat(validate145.errors);
errors = vErrors.length;
}
}
}
else {
const err13 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
validate144.errors = vErrors;
return errors === 0;
}
validate144.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


const schema63 = {"anyOf":[{"enum":["plain","terminal","orca"]},{"$ref":"shared10"}]};

function validate159(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate159.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
const _errs0 = errors;
let valid0 = false;
const _errs1 = errors;
if(!(((data === "plain") || (data === "terminal")) || (data === "orca"))){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
var _valid0 = _errs1 === errors;
valid0 = valid0 || _valid0;
const _errs2 = errors;
if(!(validate126(data, {instancePath,parentData,parentDataProperty,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate126.errors : vErrors.concat(validate126.errors);
errors = vErrors.length;
}
var _valid0 = _errs2 === errors;
valid0 = valid0 || _valid0;
if(!valid0){
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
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
validate159.errors = vErrors;
return errors === 0;
}
validate159.evaluated = {"dynamicProps":false,"dynamicItems":false};


const schema64 = {"enum":["none","srt","podman","docker"]};

function validate161(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate161.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(!((((data === "none") || (data === "srt")) || (data === "podman")) || (data === "docker"))){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
validate161.errors = vErrors;
return errors === 0;
}
validate161.evaluated = {"dynamicProps":false,"dynamicItems":false};


const schema65 = {"type":"array","minItems":1,"items":{"type":"string","pattern":"^(?=.{1,253}$)(?:\\*\\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$"}};
const pattern48 = new RegExp("^(?=.{1,253}$)(?:\\*\\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$", "u");

function validate162(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate162.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(Array.isArray(data)){
if(data.length < 1){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
let data0 = data[i0];
if(typeof data0 === "string"){
if(!pattern48.test(data0)){
const err1 = {instancePath:instancePath+"/" + i0,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
else {
const err2 = {instancePath:instancePath+"/" + i0,params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
}
else {
const err3 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
validate162.errors = vErrors;
return errors === 0;
}
validate162.evaluated = {"items":true,"dynamicProps":false,"dynamicItems":false};


const schema66 = {"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$"};
const pattern49 = new RegExp("^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$", "u");

function validate163(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate163.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(typeof data === "string"){
if(!pattern49.test(data)){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
else {
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
validate163.errors = vErrors;
return errors === 0;
}
validate163.evaluated = {"dynamicProps":false,"dynamicItems":false};


const schema67 = {"type":"array","items":{"type":"string","pattern":"[^]"},"minItems":1};

function validate164(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate164.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(Array.isArray(data)){
if(data.length < 1){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
let data0 = data[i0];
if(typeof data0 === "string"){
if(!pattern9.test(data0)){
const err1 = {instancePath:instancePath+"/" + i0,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
else {
const err2 = {instancePath:instancePath+"/" + i0,params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
}
else {
const err3 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
validate164.errors = vErrors;
return errors === 0;
}
validate164.evaluated = {"items":true,"dynamicProps":false,"dynamicItems":false};


const schema68 = {"type":"boolean"};

function validate165(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate165.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(typeof data !== "boolean"){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
validate165.errors = vErrors;
return errors === 0;
}
validate165.evaluated = {"dynamicProps":false,"dynamicItems":false};


const schema69 = {"enum":["podman","docker"]};

function validate166(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate166.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(!((data === "podman") || (data === "docker"))){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
validate166.errors = vErrors;
return errors === 0;
}
validate166.evaluated = {"dynamicProps":false,"dynamicItems":false};


const schema70 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"tokens":{"type":"boolean"},"outputTokens":{"type":"boolean"},"minutes":{"type":"boolean"},"waits":{"anyOf":[{"const":false},{"$ref":"shared15"}]},"progress":{"type":"boolean"}}};
const schema71 = {"type":"integer","minimum":1,"maximum":168};

function validate168(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate168.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(!(((typeof data == "number") && (!(data % 1) && !isNaN(data))) && (isFinite(data)))){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if((typeof data == "number") && (isFinite(data))){
if(data > 168 || isNaN(data)){
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
if(data < 1 || isNaN(data)){
const err2 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
validate168.errors = vErrors;
return errors === 0;
}
validate168.evaluated = {"dynamicProps":false,"dynamicItems":false};


function validate167(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate167.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((((((key0 === "tokens") || (key0 === "outputTokens")) || (key0 === "minutes")) || (key0 === "waits")) || (key0 === "progress")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.tokens !== undefined && func0.call(data, "tokens")){
if(typeof data.tokens !== "boolean"){
const err1 = {instancePath:instancePath+"/tokens",params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
if(data.outputTokens !== undefined && func0.call(data, "outputTokens")){
if(typeof data.outputTokens !== "boolean"){
const err2 = {instancePath:instancePath+"/outputTokens",params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
if(data.minutes !== undefined && func0.call(data, "minutes")){
if(typeof data.minutes !== "boolean"){
const err3 = {instancePath:instancePath+"/minutes",params:{}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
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
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
var _valid0 = _errs10 === errors;
valid1 = valid1 || _valid0;
const _errs11 = errors;
if(!(validate168(data3, {instancePath:instancePath+"/waits",parentData:data,parentDataProperty:"waits",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate168.errors : vErrors.concat(validate168.errors);
errors = vErrors.length;
}
var _valid0 = _errs11 === errors;
valid1 = valid1 || _valid0;
if(!valid1){
const err5 = {instancePath:instancePath+"/waits",params:{}};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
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
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
}
else {
const err7 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
validate167.errors = vErrors;
return errors === 0;
}
validate167.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


const schema72 = {"anyOf":[{"const":"auto"},{"$ref":"shared16"}]};
const schema73 = {"type":"integer","minimum":1,"maximum":64};

function validate171(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate171.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(!(((typeof data == "number") && (!(data % 1) && !isNaN(data))) && (isFinite(data)))){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if((typeof data == "number") && (isFinite(data))){
if(data > 64 || isNaN(data)){
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
if(data < 1 || isNaN(data)){
const err2 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
validate171.errors = vErrors;
return errors === 0;
}
validate171.evaluated = {"dynamicProps":false,"dynamicItems":false};


function validate170(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate170.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
const _errs0 = errors;
let valid0 = false;
const _errs1 = errors;
if("auto" !== data){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
var _valid0 = _errs1 === errors;
valid0 = valid0 || _valid0;
const _errs2 = errors;
if(!(validate171(data, {instancePath,parentData,parentDataProperty,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate171.errors : vErrors.concat(validate171.errors);
errors = vErrors.length;
}
var _valid0 = _errs2 === errors;
valid0 = valid0 || _valid0;
if(!valid0){
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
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
validate170.errors = vErrors;
return errors === 0;
}
validate170.evaluated = {"dynamicProps":false,"dynamicItems":false};


const schema74 = {"type":"integer","minimum":1,"maximum":1000};

function validate173(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate173.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(!(((typeof data == "number") && (!(data % 1) && !isNaN(data))) && (isFinite(data)))){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if((typeof data == "number") && (isFinite(data))){
if(data > 1000 || isNaN(data)){
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
if(data < 1 || isNaN(data)){
const err2 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
validate173.errors = vErrors;
return errors === 0;
}
validate173.evaluated = {"dynamicProps":false,"dynamicItems":false};


const schema75 = {"type":"integer","minimum":1,"maximum":1000};

function validate174(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate174.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(!(((typeof data == "number") && (!(data % 1) && !isNaN(data))) && (isFinite(data)))){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if((typeof data == "number") && (isFinite(data))){
if(data > 1000 || isNaN(data)){
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
if(data < 1 || isNaN(data)){
const err2 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
validate174.errors = vErrors;
return errors === 0;
}
validate174.evaluated = {"dynamicProps":false,"dynamicItems":false};


const schema76 = {"type":"string","pattern":"^([01]\\d|2[0-3]):([0-5]\\d)-([01]\\d|2[0-3]):([0-5]\\d)$"};
const pattern52 = new RegExp("^([01]\\d|2[0-3]):([0-5]\\d)-([01]\\d|2[0-3]):([0-5]\\d)$", "u");

function validate175(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate175.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(typeof data === "string"){
if(!pattern52.test(data)){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
else {
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
validate175.errors = vErrors;
return errors === 0;
}
validate175.evaluated = {"dynamicProps":false,"dynamicItems":false};


const schema77 = {"type":"integer","minimum":1,"maximum":168};

function validate176(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate176.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(!(((typeof data == "number") && (!(data % 1) && !isNaN(data))) && (isFinite(data)))){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if((typeof data == "number") && (isFinite(data))){
if(data > 168 || isNaN(data)){
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
if(data < 1 || isNaN(data)){
const err2 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
validate176.errors = vErrors;
return errors === 0;
}
validate176.evaluated = {"dynamicProps":false,"dynamicItems":false};


const schema78 = {"type":"integer","minimum":1,"maximum":168};

function validate177(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate177.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(!(((typeof data == "number") && (!(data % 1) && !isNaN(data))) && (isFinite(data)))){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if((typeof data == "number") && (isFinite(data))){
if(data > 168 || isNaN(data)){
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
if(data < 1 || isNaN(data)){
const err2 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
validate177.errors = vErrors;
return errors === 0;
}
validate177.evaluated = {"dynamicProps":false,"dynamicItems":false};


const schema79 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"owners":{},"repos":{},"paused":{"type":"array","items":{"type":"string","pattern":"^(?!.*\\.[Gg][Ii][Tt](?:#|$))[A-Za-z0-9_][A-Za-z0-9._-]*(?:\\/(?!\\.\\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,2}$"},"uniqueItems":true},"cleanupTime":{"type":"string","pattern":"^([01]\\d|2[0-3]):[0-5]\\d$"},"logLevel":{"enum":["off","error","warn","info","debug"]},"logDays":{"type":"integer","minimum":7,"maximum":365}}};
const pattern55 = new RegExp("^([01]\\d|2[0-3]):[0-5]\\d$", "u");

function validate178(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate178.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((((((key0 === "owners") || (key0 === "repos")) || (key0 === "paused")) || (key0 === "cleanupTime")) || (key0 === "logLevel")) || (key0 === "logDays")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.paused !== undefined && func0.call(data, "paused")){
let data0 = data.paused;
if(Array.isArray(data0)){
const len0 = data0.length;
for(let i0=0; i0<len0; i0++){
let data1 = data0[i0];
if(typeof data1 === "string"){
if(!pattern33.test(data1)){
const err1 = {instancePath:instancePath+"/paused/" + i0,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
else {
const err2 = {instancePath:instancePath+"/paused/" + i0,params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
let i1 = data0.length;
let j0;
if(i1 > 1){
const indices0 = {};
for(;i1--;){
let item0 = data0[i1];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
j0 = indices0[item0];
const err3 = {instancePath:instancePath+"/paused",params:{}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
break;
}
indices0[item0] = i1;
}
}
}
else {
const err4 = {instancePath:instancePath+"/paused",params:{}};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
if(data.cleanupTime !== undefined && func0.call(data, "cleanupTime")){
let data2 = data.cleanupTime;
if(typeof data2 === "string"){
if(!pattern55.test(data2)){
const err5 = {instancePath:instancePath+"/cleanupTime",params:{}};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
else {
const err6 = {instancePath:instancePath+"/cleanupTime",params:{}};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
if(data.logLevel !== undefined && func0.call(data, "logLevel")){
let data3 = data.logLevel;
if(!(((((data3 === "off") || (data3 === "error")) || (data3 === "warn")) || (data3 === "info")) || (data3 === "debug"))){
const err7 = {instancePath:instancePath+"/logLevel",params:{}};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
if(data.logDays !== undefined && func0.call(data, "logDays")){
let data4 = data.logDays;
if(!(((typeof data4 == "number") && (!(data4 % 1) && !isNaN(data4))) && (isFinite(data4)))){
const err8 = {instancePath:instancePath+"/logDays",params:{}};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
if((typeof data4 == "number") && (isFinite(data4))){
if(data4 > 365 || isNaN(data4)){
const err9 = {instancePath:instancePath+"/logDays",params:{}};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
if(data4 < 7 || isNaN(data4)){
const err10 = {instancePath:instancePath+"/logDays",params:{}};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
}
}
}
else {
const err11 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
validate178.errors = vErrors;
return errors === 0;
}
validate178.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


const schema80 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"stalePollMinutes":{"$ref":"shared1"},"failedTaskHours":{"$ref":"shared1"},"usageNearPoints":{"$ref":"shared1"}}};

function validate179(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate179.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((((key0 === "stalePollMinutes") || (key0 === "failedTaskHours")) || (key0 === "usageNearPoints")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.stalePollMinutes !== undefined && func0.call(data, "stalePollMinutes")){
if(!(validate79(data.stalePollMinutes, {instancePath:instancePath+"/stalePollMinutes",parentData:data,parentDataProperty:"stalePollMinutes",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate79.errors : vErrors.concat(validate79.errors);
errors = vErrors.length;
}
}
if(data.failedTaskHours !== undefined && func0.call(data, "failedTaskHours")){
if(!(validate79(data.failedTaskHours, {instancePath:instancePath+"/failedTaskHours",parentData:data,parentDataProperty:"failedTaskHours",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate79.errors : vErrors.concat(validate79.errors);
errors = vErrors.length;
}
}
if(data.usageNearPoints !== undefined && func0.call(data, "usageNearPoints")){
if(!(validate79(data.usageNearPoints, {instancePath:instancePath+"/usageNearPoints",parentData:data,parentDataProperty:"usageNearPoints",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate79.errors : vErrors.concat(validate79.errors);
errors = vErrors.length;
}
}
}
else {
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
validate179.errors = vErrors;
return errors === 0;
}
validate179.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


const schema81 = {"enum":["high","normal","low"]};

function validate183(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate183.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(!(((data === "high") || (data === "normal")) || (data === "low"))){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
validate183.errors = vErrors;
return errors === 0;
}
validate183.evaluated = {"dynamicProps":false,"dynamicItems":false};


const schema82 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"maxWorkers":{"$ref":"shared16"},"maxOpenPullRequests":{"$ref":"shared7"}}};

function validate184(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate184.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((key0 === "maxWorkers") || (key0 === "maxOpenPullRequests")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.maxWorkers !== undefined && func0.call(data, "maxWorkers")){
if(!(validate171(data.maxWorkers, {instancePath:instancePath+"/maxWorkers",parentData:data,parentDataProperty:"maxWorkers",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate171.errors : vErrors.concat(validate171.errors);
errors = vErrors.length;
}
}
if(data.maxOpenPullRequests !== undefined && func0.call(data, "maxOpenPullRequests")){
if(!(validate113(data.maxOpenPullRequests, {instancePath:instancePath+"/maxOpenPullRequests",parentData:data,parentDataProperty:"maxOpenPullRequests",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate113.errors : vErrors.concat(validate113.errors);
errors = vErrors.length;
}
}
}
else {
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
validate184.errors = vErrors;
return errors === 0;
}
validate184.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


const schema83 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"priority":{"enum":["high","normal","low"]},"needsHuman":{},"actions":{},"enabled":{"type":"boolean"},"session":{"$ref":"shared17"},"maxWorkers":{"$ref":"shared16"},"maxOpenPullRequests":{"$ref":"shared7"},"repos":{}}};
const schema84 = {"anyOf":[{"enum":["plain","terminal","orca"]},{"$ref":"shared10"}]};

function validate188(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate188.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
const _errs0 = errors;
let valid0 = false;
const _errs1 = errors;
if(!(((data === "plain") || (data === "terminal")) || (data === "orca"))){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
var _valid0 = _errs1 === errors;
valid0 = valid0 || _valid0;
const _errs2 = errors;
if(!(validate126(data, {instancePath,parentData,parentDataProperty,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate126.errors : vErrors.concat(validate126.errors);
errors = vErrors.length;
}
var _valid0 = _errs2 === errors;
valid0 = valid0 || _valid0;
if(!valid0){
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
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
validate188.errors = vErrors;
return errors === 0;
}
validate188.evaluated = {"dynamicProps":false,"dynamicItems":false};


function validate187(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate187.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!(((((((((key0 === "priority") || (key0 === "needsHuman")) || (key0 === "actions")) || (key0 === "enabled")) || (key0 === "session")) || (key0 === "maxWorkers")) || (key0 === "maxOpenPullRequests")) || (key0 === "repos")) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.priority !== undefined && func0.call(data, "priority")){
let data0 = data.priority;
if(!(((data0 === "high") || (data0 === "normal")) || (data0 === "low"))){
const err1 = {instancePath:instancePath+"/priority",params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
if(data.enabled !== undefined && func0.call(data, "enabled")){
if(typeof data.enabled !== "boolean"){
const err2 = {instancePath:instancePath+"/enabled",params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
if(data.session !== undefined && func0.call(data, "session")){
if(!(validate188(data.session, {instancePath:instancePath+"/session",parentData:data,parentDataProperty:"session",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate188.errors : vErrors.concat(validate188.errors);
errors = vErrors.length;
}
}
if(data.maxWorkers !== undefined && func0.call(data, "maxWorkers")){
if(!(validate171(data.maxWorkers, {instancePath:instancePath+"/maxWorkers",parentData:data,parentDataProperty:"maxWorkers",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate171.errors : vErrors.concat(validate171.errors);
errors = vErrors.length;
}
}
if(data.maxOpenPullRequests !== undefined && func0.call(data, "maxOpenPullRequests")){
if(!(validate113(data.maxOpenPullRequests, {instancePath:instancePath+"/maxOpenPullRequests",parentData:data,parentDataProperty:"maxOpenPullRequests",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate113.errors : vErrors.concat(validate113.errors);
errors = vErrors.length;
}
}
}
else {
const err3 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
validate187.errors = vErrors;
return errors === 0;
}
validate187.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


const schema85 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"path":{},"priority":{"enum":["high","normal","low"]},"needsHuman":{},"actions":{},"enabled":{"type":"boolean"},"session":{"$ref":"shared17"},"maxWorkers":{"$ref":"shared16"},"maxOpenPullRequests":{"$ref":"shared7"},"areas":{}}};

function validate193(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate193.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((func0.call(schema85.properties, key0)) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.priority !== undefined && func0.call(data, "priority")){
let data0 = data.priority;
if(!(((data0 === "high") || (data0 === "normal")) || (data0 === "low"))){
const err1 = {instancePath:instancePath+"/priority",params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
if(data.enabled !== undefined && func0.call(data, "enabled")){
if(typeof data.enabled !== "boolean"){
const err2 = {instancePath:instancePath+"/enabled",params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
if(data.session !== undefined && func0.call(data, "session")){
if(!(validate188(data.session, {instancePath:instancePath+"/session",parentData:data,parentDataProperty:"session",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate188.errors : vErrors.concat(validate188.errors);
errors = vErrors.length;
}
}
if(data.maxWorkers !== undefined && func0.call(data, "maxWorkers")){
if(!(validate171(data.maxWorkers, {instancePath:instancePath+"/maxWorkers",parentData:data,parentDataProperty:"maxWorkers",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate171.errors : vErrors.concat(validate171.errors);
errors = vErrors.length;
}
}
if(data.maxOpenPullRequests !== undefined && func0.call(data, "maxOpenPullRequests")){
if(!(validate113(data.maxOpenPullRequests, {instancePath:instancePath+"/maxOpenPullRequests",parentData:data,parentDataProperty:"maxOpenPullRequests",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate113.errors : vErrors.concat(validate113.errors);
errors = vErrors.length;
}
}
}
else {
const err3 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
validate193.errors = vErrors;
return errors === 0;
}
validate193.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


const schema86 = {"type":"array","maxItems":50,"items":{"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"when":{"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"risk":{"type":"array","minItems":1,"maxItems":50,"uniqueItems":true,"items":{"type":"string","enum":["routine","elevated","critical"]}},"repo":{"type":"array","minItems":1,"maxItems":50,"uniqueItems":true,"items":{"type":"string","pattern":"^(?!.*\\.[Gg][Ii][Tt](?:#|$))[A-Za-z0-9_][A-Za-z0-9._-]*(?:\\/(?!\\.\\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,2}$"}},"paths":{"type":"array","minItems":1,"maxItems":50,"uniqueItems":true,"items":{"type":"string","pattern":"^(?!\\/)[^\\\\\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]{1,200}$"}},"labels":{"type":"array","minItems":1,"maxItems":50,"uniqueItems":true,"items":{"type":"string","pattern":"^[^\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]{1,100}$"}}}},"template":{"$ref":"shared18"},"step":{"$ref":"shared19"}},"required":["when","template"]}};
const pattern63 = new RegExp("^(?!\\/)[^\\\\\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]{1,200}$", "u");
const pattern64 = new RegExp("^[^\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]{1,100}$", "u");
const schema87 = {"type":"string","pattern":"^(?:builtin\\/)?[a-z][a-z0-9-]{0,62}[a-z0-9]$"};
const pattern65 = new RegExp("^(?:builtin\\/)?[a-z][a-z0-9-]{0,62}[a-z0-9]$", "u");

function validate198(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate198.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(typeof data === "string"){
if(!pattern65.test(data)){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
else {
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
validate198.errors = vErrors;
return errors === 0;
}
validate198.evaluated = {"dynamicProps":false,"dynamicItems":false};

const schema88 = {"type":"string","pattern":"^[a-z][a-z0-9-]{0,63}$"};
const pattern66 = new RegExp("^[a-z][a-z0-9-]{0,63}$", "u");

function validate200(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate200.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(typeof data === "string"){
if(!pattern66.test(data)){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
else {
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
validate200.errors = vErrors;
return errors === 0;
}
validate200.evaluated = {"dynamicProps":false,"dynamicItems":false};


function validate197(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate197.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(Array.isArray(data)){
if(data.length > 50){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
let data0 = data[i0];
if(data0 && typeof data0 == "object" && !Array.isArray(data0)){
if((data0.when === undefined) || (!(func0.call(data0, "when")))){
const err1 = {instancePath:instancePath+"/" + i0,params:{missingProperty: "when"}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
if((data0.template === undefined) || (!(func0.call(data0, "template")))){
const err2 = {instancePath:instancePath+"/" + i0,params:{missingProperty: "template"}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
for(const key0 of Object.keys(data0)){
if(!((((key0 === "when") || (key0 === "template")) || (key0 === "step")) || (pattern3.test(key0)))){
const err3 = {instancePath:instancePath+"/" + i0,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
if(data0.when !== undefined && func0.call(data0, "when")){
let data1 = data0.when;
if(data1 && typeof data1 == "object" && !Array.isArray(data1)){
for(const key1 of Object.keys(data1)){
if(!(((((key1 === "risk") || (key1 === "repo")) || (key1 === "paths")) || (key1 === "labels")) || (pattern3.test(key1)))){
const err4 = {instancePath:instancePath+"/" + i0+"/when",params:{additionalProperty: key1}};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
if(data1.risk !== undefined && func0.call(data1, "risk")){
let data2 = data1.risk;
if(Array.isArray(data2)){
if(data2.length > 50){
const err5 = {instancePath:instancePath+"/" + i0+"/when/risk",params:{}};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
if(data2.length < 1){
const err6 = {instancePath:instancePath+"/" + i0+"/when/risk",params:{}};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
const len1 = data2.length;
for(let i1=0; i1<len1; i1++){
let data3 = data2[i1];
if(typeof data3 !== "string"){
const err7 = {instancePath:instancePath+"/" + i0+"/when/risk/" + i1,params:{}};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
if(!(((data3 === "routine") || (data3 === "elevated")) || (data3 === "critical"))){
const err8 = {instancePath:instancePath+"/" + i0+"/when/risk/" + i1,params:{}};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
let i2 = data2.length;
let j0;
if(i2 > 1){
const indices0 = {};
for(;i2--;){
let item0 = data2[i2];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
j0 = indices0[item0];
const err9 = {instancePath:instancePath+"/" + i0+"/when/risk",params:{}};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
break;
}
indices0[item0] = i2;
}
}
}
else {
const err10 = {instancePath:instancePath+"/" + i0+"/when/risk",params:{}};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
}
if(data1.repo !== undefined && func0.call(data1, "repo")){
let data4 = data1.repo;
if(Array.isArray(data4)){
if(data4.length > 50){
const err11 = {instancePath:instancePath+"/" + i0+"/when/repo",params:{}};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
if(data4.length < 1){
const err12 = {instancePath:instancePath+"/" + i0+"/when/repo",params:{}};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
const len2 = data4.length;
for(let i3=0; i3<len2; i3++){
let data5 = data4[i3];
if(typeof data5 === "string"){
if(!pattern33.test(data5)){
const err13 = {instancePath:instancePath+"/" + i0+"/when/repo/" + i3,params:{}};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
}
else {
const err14 = {instancePath:instancePath+"/" + i0+"/when/repo/" + i3,params:{}};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
}
let i4 = data4.length;
let j1;
if(i4 > 1){
const indices1 = {};
for(;i4--;){
let item1 = data4[i4];
if(typeof item1 !== "string"){
continue;
}
if(typeof indices1[item1] == "number"){
j1 = indices1[item1];
const err15 = {instancePath:instancePath+"/" + i0+"/when/repo",params:{}};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
break;
}
indices1[item1] = i4;
}
}
}
else {
const err16 = {instancePath:instancePath+"/" + i0+"/when/repo",params:{}};
if(vErrors === null){
vErrors = [err16];
}
else {
vErrors.push(err16);
}
errors++;
}
}
if(data1.paths !== undefined && func0.call(data1, "paths")){
let data6 = data1.paths;
if(Array.isArray(data6)){
if(data6.length > 50){
const err17 = {instancePath:instancePath+"/" + i0+"/when/paths",params:{}};
if(vErrors === null){
vErrors = [err17];
}
else {
vErrors.push(err17);
}
errors++;
}
if(data6.length < 1){
const err18 = {instancePath:instancePath+"/" + i0+"/when/paths",params:{}};
if(vErrors === null){
vErrors = [err18];
}
else {
vErrors.push(err18);
}
errors++;
}
const len3 = data6.length;
for(let i5=0; i5<len3; i5++){
let data7 = data6[i5];
if(typeof data7 === "string"){
if(!pattern63.test(data7)){
const err19 = {instancePath:instancePath+"/" + i0+"/when/paths/" + i5,params:{}};
if(vErrors === null){
vErrors = [err19];
}
else {
vErrors.push(err19);
}
errors++;
}
}
else {
const err20 = {instancePath:instancePath+"/" + i0+"/when/paths/" + i5,params:{}};
if(vErrors === null){
vErrors = [err20];
}
else {
vErrors.push(err20);
}
errors++;
}
}
let i6 = data6.length;
let j2;
if(i6 > 1){
const indices2 = {};
for(;i6--;){
let item2 = data6[i6];
if(typeof item2 !== "string"){
continue;
}
if(typeof indices2[item2] == "number"){
j2 = indices2[item2];
const err21 = {instancePath:instancePath+"/" + i0+"/when/paths",params:{}};
if(vErrors === null){
vErrors = [err21];
}
else {
vErrors.push(err21);
}
errors++;
break;
}
indices2[item2] = i6;
}
}
}
else {
const err22 = {instancePath:instancePath+"/" + i0+"/when/paths",params:{}};
if(vErrors === null){
vErrors = [err22];
}
else {
vErrors.push(err22);
}
errors++;
}
}
if(data1.labels !== undefined && func0.call(data1, "labels")){
let data8 = data1.labels;
if(Array.isArray(data8)){
if(data8.length > 50){
const err23 = {instancePath:instancePath+"/" + i0+"/when/labels",params:{}};
if(vErrors === null){
vErrors = [err23];
}
else {
vErrors.push(err23);
}
errors++;
}
if(data8.length < 1){
const err24 = {instancePath:instancePath+"/" + i0+"/when/labels",params:{}};
if(vErrors === null){
vErrors = [err24];
}
else {
vErrors.push(err24);
}
errors++;
}
const len4 = data8.length;
for(let i7=0; i7<len4; i7++){
let data9 = data8[i7];
if(typeof data9 === "string"){
if(!pattern64.test(data9)){
const err25 = {instancePath:instancePath+"/" + i0+"/when/labels/" + i7,params:{}};
if(vErrors === null){
vErrors = [err25];
}
else {
vErrors.push(err25);
}
errors++;
}
}
else {
const err26 = {instancePath:instancePath+"/" + i0+"/when/labels/" + i7,params:{}};
if(vErrors === null){
vErrors = [err26];
}
else {
vErrors.push(err26);
}
errors++;
}
}
let i8 = data8.length;
let j3;
if(i8 > 1){
const indices3 = {};
for(;i8--;){
let item3 = data8[i8];
if(typeof item3 !== "string"){
continue;
}
if(typeof indices3[item3] == "number"){
j3 = indices3[item3];
const err27 = {instancePath:instancePath+"/" + i0+"/when/labels",params:{}};
if(vErrors === null){
vErrors = [err27];
}
else {
vErrors.push(err27);
}
errors++;
break;
}
indices3[item3] = i8;
}
}
}
else {
const err28 = {instancePath:instancePath+"/" + i0+"/when/labels",params:{}};
if(vErrors === null){
vErrors = [err28];
}
else {
vErrors.push(err28);
}
errors++;
}
}
}
else {
const err29 = {instancePath:instancePath+"/" + i0+"/when",params:{}};
if(vErrors === null){
vErrors = [err29];
}
else {
vErrors.push(err29);
}
errors++;
}
}
if(data0.template !== undefined && func0.call(data0, "template")){
if(!(validate198(data0.template, {instancePath:instancePath+"/" + i0+"/template",parentData:data0,parentDataProperty:"template",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate198.errors : vErrors.concat(validate198.errors);
errors = vErrors.length;
}
}
if(data0.step !== undefined && func0.call(data0, "step")){
if(!(validate200(data0.step, {instancePath:instancePath+"/" + i0+"/step",parentData:data0,parentDataProperty:"step",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate200.errors : vErrors.concat(validate200.errors);
errors = vErrors.length;
}
}
}
else {
const err30 = {instancePath:instancePath+"/" + i0,params:{}};
if(vErrors === null){
vErrors = [err30];
}
else {
vErrors.push(err30);
}
errors++;
}
}
}
else {
const err31 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err31];
}
else {
vErrors.push(err31);
}
errors++;
}
validate197.errors = vErrors;
return errors === 0;
}
validate197.evaluated = {"items":true,"dynamicProps":false,"dynamicItems":false};


const schema89 = {"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"enabled":{"type":"boolean"},"trigger":{"enum":["issue.opened","issue.labeled","issue.unlabeled","issue.assigned","issue.commented","issue.closed","issue.reopened","issue.status-changed","issue.matched","pr.opened","pr.ready","pr.review-requested","pr.reviewed","pr.checks-failed","pr.checks-passed","pr.conflicted","pr.merged","pr.closed","release.published","workflow.completed","branch.pushed","run.ended","merges","schedule"]},"at":{"type":"string","pattern":"^(?:every (?:[1-46]|8|12|24)h|(?:daily|weekdays|(?:2w )?(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)|1st|2nd|3rd|[4-9]th|1\\dth|20th|21st|22nd|23rd|2[4-8]th) (?:[01]\\d|2[0-3]):[0-5]\\d)$"},"count":{"$ref":"shared20"},"filter":{"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"labels":{"$ref":"shared21"},"authors":{"$ref":"shared21"},"assignees":{"$ref":"shared21"},"statuses":{"$ref":"shared21"},"query":{"$ref":"shared21"},"branches":{"$ref":"shared21"},"reviewers":{"$ref":"shared21"},"states":{"$ref":"shared21"},"workflows":{"$ref":"shared21"},"conclusions":{"$ref":"shared21"},"templates":{"$ref":"shared21"},"outcomes":{"$ref":"shared21"}}},"flow":{"$ref":"shared18"},"step":{"$ref":"shared19"},"activeHours":{"$ref":"shared22"},"timezone":{},"maxRunsPerWindow":{"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"runs":{"$ref":"shared20"},"minutes":{"type":"integer","minimum":1,"maximum":10080}},"required":["runs","minutes"]},"models":{},"precheck":{"type":"array","minItems":1,"maxItems":50,"prefixItems":[{"type":"string","pattern":"^[A-Za-z0-9_][A-Za-z0-9._+-]{0,99}$"}],"items":{"type":"string","pattern":"^[^\\0]{0,1000}$"}}}};
const pattern68 = new RegExp("^(?:every (?:[1-46]|8|12|24)h|(?:daily|weekdays|(?:2w )?(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)|1st|2nd|3rd|[4-9]th|1\\dth|20th|21st|22nd|23rd|2[4-8]th) (?:[01]\\d|2[0-3]):[0-5]\\d)$", "u");
const pattern73 = new RegExp("^[A-Za-z0-9_][A-Za-z0-9._+-]{0,99}$", "u");
const pattern74 = new RegExp("^[^\\0]{0,1000}$", "u");
const schema90 = {"type":"integer","minimum":1,"maximum":100};

function validate203(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate203.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(!(((typeof data == "number") && (!(data % 1) && !isNaN(data))) && (isFinite(data)))){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if((typeof data == "number") && (isFinite(data))){
if(data > 100 || isNaN(data)){
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
if(data < 1 || isNaN(data)){
const err2 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
validate203.errors = vErrors;
return errors === 0;
}
validate203.evaluated = {"dynamicProps":false,"dynamicItems":false};

const schema91 = {"type":"array","minItems":1,"maxItems":50,"uniqueItems":true,"items":{"type":"string","pattern":"^[^\\s\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}](?:(?:[^\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]|\\u200d){0,253}[^\\s\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}])?$"}};
const pattern70 = new RegExp("^[^\\s\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}](?:(?:[^\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]|\\u200d){0,253}[^\\s\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}])?$", "u");

function validate205(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate205.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(Array.isArray(data)){
if(data.length > 50){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if(data.length < 1){
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
let data0 = data[i0];
if(typeof data0 === "string"){
if(!pattern70.test(data0)){
const err2 = {instancePath:instancePath+"/" + i0,params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
else {
const err3 = {instancePath:instancePath+"/" + i0,params:{}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
let i1 = data.length;
let j0;
if(i1 > 1){
const indices0 = {};
for(;i1--;){
let item0 = data[i1];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
j0 = indices0[item0];
const err4 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
break;
}
indices0[item0] = i1;
}
}
}
else {
const err5 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
validate205.errors = vErrors;
return errors === 0;
}
validate205.evaluated = {"items":true,"dynamicProps":false,"dynamicItems":false};

const schema92 = {"type":"string","pattern":"^([01]\\d|2[0-3]):([0-5]\\d)-([01]\\d|2[0-3]):([0-5]\\d)$"};

function validate220(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate220.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(typeof data === "string"){
if(!pattern52.test(data)){
const err0 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
else {
const err1 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
validate220.errors = vErrors;
return errors === 0;
}
validate220.evaluated = {"dynamicProps":false,"dynamicItems":false};


function validate202(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate202.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 of Object.keys(data)){
if(!((func0.call(schema89.properties, key0)) || (pattern3.test(key0)))){
const err0 = {instancePath,params:{additionalProperty: key0}};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.enabled !== undefined && func0.call(data, "enabled")){
if(typeof data.enabled !== "boolean"){
const err1 = {instancePath:instancePath+"/enabled",params:{}};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
if(data.trigger !== undefined && func0.call(data, "trigger")){
let data1 = data.trigger;
if(!((((((((((((((((((((((((data1 === "issue.opened") || (data1 === "issue.labeled")) || (data1 === "issue.unlabeled")) || (data1 === "issue.assigned")) || (data1 === "issue.commented")) || (data1 === "issue.closed")) || (data1 === "issue.reopened")) || (data1 === "issue.status-changed")) || (data1 === "issue.matched")) || (data1 === "pr.opened")) || (data1 === "pr.ready")) || (data1 === "pr.review-requested")) || (data1 === "pr.reviewed")) || (data1 === "pr.checks-failed")) || (data1 === "pr.checks-passed")) || (data1 === "pr.conflicted")) || (data1 === "pr.merged")) || (data1 === "pr.closed")) || (data1 === "release.published")) || (data1 === "workflow.completed")) || (data1 === "branch.pushed")) || (data1 === "run.ended")) || (data1 === "merges")) || (data1 === "schedule"))){
const err2 = {instancePath:instancePath+"/trigger",params:{}};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
if(data.at !== undefined && func0.call(data, "at")){
let data2 = data.at;
if(typeof data2 === "string"){
if(!pattern68.test(data2)){
const err3 = {instancePath:instancePath+"/at",params:{}};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
else {
const err4 = {instancePath:instancePath+"/at",params:{}};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
if(data.count !== undefined && func0.call(data, "count")){
if(!(validate203(data.count, {instancePath:instancePath+"/count",parentData:data,parentDataProperty:"count",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate203.errors : vErrors.concat(validate203.errors);
errors = vErrors.length;
}
}
if(data.filter !== undefined && func0.call(data, "filter")){
let data4 = data.filter;
if(data4 && typeof data4 == "object" && !Array.isArray(data4)){
for(const key1 of Object.keys(data4)){
if(!((func0.call(schema89.properties.filter.properties, key1)) || (pattern3.test(key1)))){
const err5 = {instancePath:instancePath+"/filter",params:{additionalProperty: key1}};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
if(data4.labels !== undefined && func0.call(data4, "labels")){
if(!(validate205(data4.labels, {instancePath:instancePath+"/filter/labels",parentData:data4,parentDataProperty:"labels",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate205.errors : vErrors.concat(validate205.errors);
errors = vErrors.length;
}
}
if(data4.authors !== undefined && func0.call(data4, "authors")){
if(!(validate205(data4.authors, {instancePath:instancePath+"/filter/authors",parentData:data4,parentDataProperty:"authors",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate205.errors : vErrors.concat(validate205.errors);
errors = vErrors.length;
}
}
if(data4.assignees !== undefined && func0.call(data4, "assignees")){
if(!(validate205(data4.assignees, {instancePath:instancePath+"/filter/assignees",parentData:data4,parentDataProperty:"assignees",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate205.errors : vErrors.concat(validate205.errors);
errors = vErrors.length;
}
}
if(data4.statuses !== undefined && func0.call(data4, "statuses")){
if(!(validate205(data4.statuses, {instancePath:instancePath+"/filter/statuses",parentData:data4,parentDataProperty:"statuses",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate205.errors : vErrors.concat(validate205.errors);
errors = vErrors.length;
}
}
if(data4.query !== undefined && func0.call(data4, "query")){
if(!(validate205(data4.query, {instancePath:instancePath+"/filter/query",parentData:data4,parentDataProperty:"query",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate205.errors : vErrors.concat(validate205.errors);
errors = vErrors.length;
}
}
if(data4.branches !== undefined && func0.call(data4, "branches")){
if(!(validate205(data4.branches, {instancePath:instancePath+"/filter/branches",parentData:data4,parentDataProperty:"branches",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate205.errors : vErrors.concat(validate205.errors);
errors = vErrors.length;
}
}
if(data4.reviewers !== undefined && func0.call(data4, "reviewers")){
if(!(validate205(data4.reviewers, {instancePath:instancePath+"/filter/reviewers",parentData:data4,parentDataProperty:"reviewers",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate205.errors : vErrors.concat(validate205.errors);
errors = vErrors.length;
}
}
if(data4.states !== undefined && func0.call(data4, "states")){
if(!(validate205(data4.states, {instancePath:instancePath+"/filter/states",parentData:data4,parentDataProperty:"states",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate205.errors : vErrors.concat(validate205.errors);
errors = vErrors.length;
}
}
if(data4.workflows !== undefined && func0.call(data4, "workflows")){
if(!(validate205(data4.workflows, {instancePath:instancePath+"/filter/workflows",parentData:data4,parentDataProperty:"workflows",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate205.errors : vErrors.concat(validate205.errors);
errors = vErrors.length;
}
}
if(data4.conclusions !== undefined && func0.call(data4, "conclusions")){
if(!(validate205(data4.conclusions, {instancePath:instancePath+"/filter/conclusions",parentData:data4,parentDataProperty:"conclusions",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate205.errors : vErrors.concat(validate205.errors);
errors = vErrors.length;
}
}
if(data4.templates !== undefined && func0.call(data4, "templates")){
if(!(validate205(data4.templates, {instancePath:instancePath+"/filter/templates",parentData:data4,parentDataProperty:"templates",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate205.errors : vErrors.concat(validate205.errors);
errors = vErrors.length;
}
}
if(data4.outcomes !== undefined && func0.call(data4, "outcomes")){
if(!(validate205(data4.outcomes, {instancePath:instancePath+"/filter/outcomes",parentData:data4,parentDataProperty:"outcomes",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate205.errors : vErrors.concat(validate205.errors);
errors = vErrors.length;
}
}
}
else {
const err6 = {instancePath:instancePath+"/filter",params:{}};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
if(data.flow !== undefined && func0.call(data, "flow")){
if(!(validate198(data.flow, {instancePath:instancePath+"/flow",parentData:data,parentDataProperty:"flow",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate198.errors : vErrors.concat(validate198.errors);
errors = vErrors.length;
}
}
if(data.step !== undefined && func0.call(data, "step")){
if(!(validate200(data.step, {instancePath:instancePath+"/step",parentData:data,parentDataProperty:"step",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate200.errors : vErrors.concat(validate200.errors);
errors = vErrors.length;
}
}
if(data.activeHours !== undefined && func0.call(data, "activeHours")){
if(!(validate220(data.activeHours, {instancePath:instancePath+"/activeHours",parentData:data,parentDataProperty:"activeHours",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate220.errors : vErrors.concat(validate220.errors);
errors = vErrors.length;
}
}
if(data.maxRunsPerWindow !== undefined && func0.call(data, "maxRunsPerWindow")){
let data20 = data.maxRunsPerWindow;
if(data20 && typeof data20 == "object" && !Array.isArray(data20)){
if((data20.runs === undefined) || (!(func0.call(data20, "runs")))){
const err7 = {instancePath:instancePath+"/maxRunsPerWindow",params:{missingProperty: "runs"}};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
if((data20.minutes === undefined) || (!(func0.call(data20, "minutes")))){
const err8 = {instancePath:instancePath+"/maxRunsPerWindow",params:{missingProperty: "minutes"}};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
for(const key2 of Object.keys(data20)){
if(!(((key2 === "runs") || (key2 === "minutes")) || (pattern3.test(key2)))){
const err9 = {instancePath:instancePath+"/maxRunsPerWindow",params:{additionalProperty: key2}};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
}
if(data20.runs !== undefined && func0.call(data20, "runs")){
if(!(validate203(data20.runs, {instancePath:instancePath+"/maxRunsPerWindow/runs",parentData:data20,parentDataProperty:"runs",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate203.errors : vErrors.concat(validate203.errors);
errors = vErrors.length;
}
}
if(data20.minutes !== undefined && func0.call(data20, "minutes")){
let data22 = data20.minutes;
if(!(((typeof data22 == "number") && (!(data22 % 1) && !isNaN(data22))) && (isFinite(data22)))){
const err10 = {instancePath:instancePath+"/maxRunsPerWindow/minutes",params:{}};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
if((typeof data22 == "number") && (isFinite(data22))){
if(data22 > 10080 || isNaN(data22)){
const err11 = {instancePath:instancePath+"/maxRunsPerWindow/minutes",params:{}};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
if(data22 < 1 || isNaN(data22)){
const err12 = {instancePath:instancePath+"/maxRunsPerWindow/minutes",params:{}};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
}
}
}
else {
const err13 = {instancePath:instancePath+"/maxRunsPerWindow",params:{}};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
}
if(data.precheck !== undefined && func0.call(data, "precheck")){
let data23 = data.precheck;
if(Array.isArray(data23)){
if(data23.length > 50){
const err14 = {instancePath:instancePath+"/precheck",params:{}};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
if(data23.length < 1){
const err15 = {instancePath:instancePath+"/precheck",params:{}};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
}
const len0 = data23.length;
if(len0 > 0){
let data24 = data23[0];
if(typeof data24 === "string"){
if(!pattern73.test(data24)){
const err16 = {instancePath:instancePath+"/precheck/0",params:{}};
if(vErrors === null){
vErrors = [err16];
}
else {
vErrors.push(err16);
}
errors++;
}
}
else {
const err17 = {instancePath:instancePath+"/precheck/0",params:{}};
if(vErrors === null){
vErrors = [err17];
}
else {
vErrors.push(err17);
}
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
if(!pattern74.test(data25)){
const err18 = {instancePath:instancePath+"/precheck/" + i0,params:{}};
if(vErrors === null){
vErrors = [err18];
}
else {
vErrors.push(err18);
}
errors++;
}
}
else {
const err19 = {instancePath:instancePath+"/precheck/" + i0,params:{}};
if(vErrors === null){
vErrors = [err19];
}
else {
vErrors.push(err19);
}
errors++;
}
var valid4 = _errs36 === errors;
}
}
}
else {
const err20 = {instancePath:instancePath+"/precheck",params:{}};
if(vErrors === null){
vErrors = [err20];
}
else {
vErrors.push(err20);
}
errors++;
}
}
}
else {
const err21 = {instancePath,params:{}};
if(vErrors === null){
vErrors = [err21];
}
else {
vErrors.push(err21);
}
errors++;
}
validate202.errors = vErrors;
return errors === 0;
}
validate202.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};

