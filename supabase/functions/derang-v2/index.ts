import categories from "./questions.json" with { type: "json" };

const url = Deno.env.get("SUPABASE_URL")!;
const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const googleEnabled = true;
const authKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const origin = "https://rashedbayani.github.io";
const core = categories.slice(0,5).map(c => c.id);
const extras = categories.filter(c => ![...core,"style","politics"].includes(c.id));
const allowedConsent = ["style","politics","text"];
const questionIds = Object.fromEntries(categories.map(c => [c.id,c.items.map(q => q.id)]));
const clean = (v: unknown,n: number) => typeof v === "string" ? v.trim().slice(0,n) : "";
const hex = (bytes: Uint8Array) => [...bytes].map(n => n.toString(16).padStart(2,"0")).join("");
const random = (n: number) => hex(crypto.getRandomValues(new Uint8Array(n)));
const hash = async (v: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v))));
const headers = {"Content-Type":"application/json","Cache-Control":"no-store","Access-Control-Allow-Origin":origin,
  "Access-Control-Allow-Headers":"Content-Type, Authorization","Access-Control-Allow-Methods":"GET, POST, OPTIONS","Vary":"Origin"};
const send = (data: unknown,status=200) => new Response(JSON.stringify(data),{status,headers});
const reject = (message:string,status:number) => send({message},status);

async function verifiedGoogleUser(token: string) {
  if (!token) return null;
  const response = await fetch(url+"/auth/v1/user",{
    headers:{apikey:authKey,Authorization:"Bearer "+token},signal:AbortSignal.timeout(12000)
  });
  if (!response.ok) return null;
  const user = await response.json();
  return user.id && user.email_confirmed_at && user.identities?.some((identity:{provider:string}) => identity.provider==="google")
    ? user : null;
}

async function rpc(action:string,credential="",payload:object={}) {
  const response = await fetch(url+"/rest/v1/rpc/derang_group_request", {
    method:"POST", headers:{apikey:secret,Authorization:"Bearer "+secret,"Content-Type":"application/json"},
    body:JSON.stringify({action,credential,payload})
  });
  if (!response.ok) {
    console.error("Derang database request failed", action, response.status);
    throw new Error("Database request failed");
  }
  return response.json();
}

const analysisVersion = "persian-v1";
const openAIKey = Deno.env.get("OPENAI_API_KEY");
function analysisInput(report: { totals: Record<string, {score:number;count:number}> }) {
  return categories.flatMap(c => c.items.flatMap(q => {
    const total = report.totals[q.id];
    return total ? [{ category:c.title, question:q.prompt.replaceAll("{نام}","این فرد"),
      scale:q.scale, score:total.score, responses:total.count }] : [];
  }));
}
async function analysisCache(operation:string,credential:string,lease:string|null=null,summary:string|null=null) {
  const response = await fetch(url+"/rest/v1/rpc/derang_report_analysis", {
    method:"POST",headers:{apikey:secret,Authorization:"Bearer "+secret,"Content-Type":"application/json"},
    body:JSON.stringify({operation,credential,analysis_version:analysisVersion,request_lease:lease,analysis_text:summary})
  });
  if (!response.ok) throw new Error("Analysis cache request failed");
  return response.json();
}
async function analyze(credential:string, report: { totals: Record<string,{score:number;count:number}> }) {
  if (!openAIKey) return reject("تحلیل هوش مصنوعی هنوز فعال نشده است.",503);
  const input = analysisInput(report);
  if (input.length < 2) return reject("برای تحلیل، نتیجهٔ قابل‌نمایش دست‌کم دو سؤال لازم است.",409);
  const lease = crypto.randomUUID();
  const cached = await analysisCache("claim",credential,lease);
  if (cached.summary) return send({summary:cached.summary});
  if (!cached.claimed) return reject("تحلیل هنوز آماده نیست. کمی بعد دوباره امتحان کن.",409);
  try {
    const result = await fetch("https://api.openai.com/v1/responses", {
      method:"POST",headers:{Authorization:"Bearer "+openAIKey,"Content-Type":"application/json"},
      signal:AbortSignal.timeout(25000),
      body:JSON.stringify({model:"gpt-4.1-mini",store:false,max_output_tokens:500,
        instructions:"یک جمع‌بندی حرفه‌ای و کوتاه به فارسی روان، در دو یا سه بند و حداکثر ۱۱۰ کلمه بنویس. فقط به داده‌های داده‌شده تکیه کن. نمره‌ها از پنج و مربوط به برداشت دوستان هستند. اگر داده اجازه می‌دهد، یک نقطه قوت و یک فرصت بهبود با یک گام عملی کوچک ذکر کن. تعداد کم پاسخ‌ها را در تفسیر لحاظ کن. تشخیص، برچسب شخصیتی، حدس دربارهٔ هویت یا عقاید سیاسی، رتبه‌بندی گروهی، نتیجه‌گیری قطعی و قالب مارک‌داون ممنوع است. اگر اختلاف معنی‌داری دیده نمی‌شود آن را بیان کن و تفاوت ساختگی نساز.",
        input:JSON.stringify(input)})
    });
    if (!result.ok) {
      console.error("OpenAI summary failed",result.status);
      return reject("تحلیل آماده نشد. حدود یک دقیقه دیگر دوباره امتحان کن.",502);
    }
    const data = await result.json();
    const summary = (data.output ?? []).flatMap((item: {type:string;content?:{type:string;text?:string}[]}) =>
      item.type === "message" ? (item.content ?? []).filter(part => part.type === "output_text").map(part => part.text ?? "") : []
    ).join("\n").trim();
    if (data.status !== "completed" || !summary || summary.length > 1600) {
      return reject("تحلیل کامل دریافت نشد. حدود یک دقیقه دیگر دوباره امتحان کن.",502);
    }
    const saved = await analysisCache("complete",credential,lease,summary);
    if (!saved.saved) return reject("تحلیل هنوز آماده نیست. کمی بعد دوباره امتحان کن.",409);
    return send({summary});
  } catch {
    return reject("تحلیل آماده نشد. حدود یک دقیقه دیگر دوباره امتحان کن.",502);
  }
}

async function readBody(req: Request) {
  const reader = req.body?.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  if (!reader) return null;
  while (true) {
    const {value,done} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 32768) { await reader.cancel(); return null; }
    text += decoder.decode(value,{stream:true});
  }
  try {
    const body = JSON.parse(text + decoder.decode());
    return body && typeof body === "object" && !Array.isArray(body) ? body : null;
  } catch { return null; }
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response(null,{status:204,headers});
  const pathname = new URL(req.url).pathname;
  const path = pathname.replace(/^\/(?:functions\/v1\/)?derang-v2(?=\/|$)/,"");
  const post = req.method === "POST";
  const get = req.method === "GET";
  const token = req.headers.get("authorization")?.match(/^Bearer (.{1,4096})$/i)?.[1] ?? "";
  try {
    if (get && path === "/public-posts") {
      const requested = Number(new URL(req.url).searchParams.get("page") ?? 0);
      const page = Number.isSafeInteger(requested) && requested >= 0 && requested <= 10000 ? requested : 0;
      const response = await fetch(url+"/rest/v1/rpc/derang_public_habits",{
        method:"POST",headers:{apikey:secret,Authorization:"Bearer "+secret,"Content-Type":"application/json"},
        body:JSON.stringify({page_number:page}),signal:AbortSignal.timeout(12000)
      });
      if (!response.ok) throw new Error("Public posts request failed");
      return send(await response.json());
    }
    if (get && path === "/health") return send(await rpc("health"));
    const body = post ? await readBody(req) : {};
    if (!body) return reject("فرمت درخواست معتبر نیست.",400);
    if (get && path === "/categories") return send(extras.map(({id,title}) => ({id,title})));
    if (post && path === "/habits") {
      const user = await verifiedGoogleUser(clean(body.googleToken,8192));
      if (!user) return reject("برای ادامه دوباره با گوگل وارد شو.",401);
      const {action,listing,id,reaction,decision} = body;
      const offset = Number.isSafeInteger(body.offset) && body.offset >= 0 ? body.offset : 0;
      const response = await fetch(url+"/rest/v1/rpc/derang_habit_request",{
        method:"POST",headers:{apikey:secret,Authorization:"Bearer "+secret,"Content-Type":"application/json"},
        body:JSON.stringify({viewer:user.id,payload:{action,listing,id,reaction,decision,offset,
          body:typeof body.body === "string" ? body.body.trim() : null}}),signal:AbortSignal.timeout(12000)
      });
      if (!response.ok) throw new Error("Habits database request failed");
      const result = await response.json();
      return result.status ? reject(result.message ?? "این درخواست برایت در دسترس نیست.",result.status) : send(result);
    }
    if (post && path === "/account") {
      const user = await verifiedGoogleUser(clean(body.googleToken,8192));
      if (!user) return reject("برای ادامه دوباره با گوگل وارد شو.",401);
      const action = body.action;
      const claims: Record<string,unknown> = {};
      let sessionToken = "";
      let ownerKey = "";
      if (action === "join") {
        const groupKey = clean(body.groupKey,80).toUpperCase().replace(/[\s-]/g,"");
        const name = clean(body.name,80);
        if (!/^[0-9A-F]{24}$/.test(groupKey) || !name) return reject("نام و کلید گروه معتبر وارد کن.",400);
        Object.assign(claims,{groupHash:await hash(groupKey),name,codeHash:await hash(random(16))});
      } else if (action === "create") {
        const name = clean(body.name,80);
        const selected = extras.filter(c => Array.isArray(body.categories) && body.categories.includes(c.id)).map(c => c.id);
        if (!name || !Number.isSafeInteger(body.deadline) || body.deadline <= Date.now() || selected.length > 3) {
          return reject("نام گروه، مهلت و دسته‌ها را بررسی کن.",400);
        }
        const groupKey = random(12).toUpperCase();
        ownerKey = random(16).toUpperCase();
        sessionToken = random(32);
        Object.assign(claims,{name,deadline:body.deadline,categories:[...core,...selected],groupKey,
          groupHash:await hash(groupKey),ownerHash:await hash(ownerKey),sessionHash:await hash(sessionToken)});
      } else if (action === "open") {
        if (!["owner","member"].includes(body.role)) return reject("نوع دسترسی معتبر نیست.",400);
        sessionToken = random(32);
        Object.assign(claims,{id:clean(body.id,36),role:body.role,sessionHash:await hash(sessionToken)});
      } else if (action !== "list") return reject("صفحه پیدا نشد.",404);
      const response = await fetch(url+"/rest/v1/rpc/derang_account_request",{
        method:"POST",headers:{apikey:secret,Authorization:"Bearer "+secret,"Content-Type":"application/json"},
        body:JSON.stringify({action,user_id:user.id,payload:claims}),signal:AbortSignal.timeout(12000)
      });
      if (!response.ok) throw new Error("Account database request failed");
      const result = await response.json();
      if (result.status) return reject(result.message ?? "درخواست انجام نشد.",result.status);
      if (action === "list") return send({name:clean(user.user_metadata?.full_name,80),groups:result.groups});
      if (action === "create") return send({token:sessionToken,groupKey:claims.groupKey,ownerKey});
      if (action === "open") return send({token:sessionToken,groupKey:result.groupKey ?? ""});
      return send({});
    }
    if (post && path === "/groups") {
      const name = clean(body.name,80);
      const selected = extras.filter(c => Array.isArray(body.categories) && body.categories.includes(c.id)).map(c => c.id);
      if (!name || !Number.isSafeInteger(body.deadline) || body.deadline <= Date.now() || selected.length > 3) {
        return reject("نام گروه، مهلت و دسته‌ها را بررسی کن.",400);
      }
      const groupKey = random(12).toUpperCase();
      const ownerKey = random(16).toUpperCase();
      const ownerToken = random(32);
      const result = await rpc("new_group",await hash(ownerToken),{name,deadline:body.deadline,categories:[...core,...selected],
        groupHash:await hash(groupKey),ownerHash:await hash(ownerKey)});
      return result.status ? reject(result.message,result.status) : send({groupKey,ownerKey,token:ownerToken});
    }
    if (post && ["/access/member","/access/owner"].includes(path)) {
      const owner = path.endsWith("/owner");
      const normalize = (value: unknown) => clean(value,80).toUpperCase().replace(/[\s-]/g,"");
      const groupKey = normalize(body.groupKey);
      const key = normalize(body.key);
      if (!/^[0-9A-F]{24}$/.test(groupKey) || !/^[0-9A-F]{32}$/.test(key)) {
        return reject("کلیدهای واردشده معتبر نیستند.",401);
      }
      const freshToken = random(32);
      const result = await rpc(owner ? "owner_login" : "member_login",await hash(freshToken),
        {groupHash:await hash(groupKey),keyHash:await hash(key)});
      return result.status ? reject(result.message,result.status) : send({token:freshToken});
    }
    if (get && path === "/membership-config") return send({googleEnabled});
    if (post && path === "/membership-google-session") {
      const code = clean(body.code,512);
      const verifier = clean(body.verifier,128);
      if (!code || !/^[a-f0-9]{64}$/.test(verifier)) return reject("درخواست ورود معتبر نیست.",400);
      const response = await fetch(url+"/auth/v1/token?grant_type=pkce", {
        method:"POST",headers:{apikey:authKey,"Content-Type":"application/json"},
        body:JSON.stringify({auth_code:code,code_verifier:verifier}),signal:AbortSignal.timeout(12000)
      });
      if (!response.ok) return reject("ورود با گوگل کامل نشد. دوباره تلاش کن.",400);
      const session = await response.json();
      if (!session.access_token) return reject("ورود با گوگل کامل نشد.",400);
      return send({accessToken:session.access_token});
    }
    if (post && ["/register","/recover-key","/link-email"].includes(path)) {
      const groupKey = clean(body.groupKey,24).toUpperCase();
      const key = clean(body.key,32).toUpperCase();
      const name = clean(body.name,80);
      if (path !== "/link-email" && (!/^[0-9A-F]{24}$/.test(groupKey) || !/^[0-9A-F]{32}$/.test(key))) {
        return reject("کلید گروه یا کلید شخصی معتبر نیست.",400);
      }
      if (path === "/register" && !name) return reject("نام را وارد کن.",400);
      if (path === "/link-email" && !/^[a-f0-9]{64}$/.test(token)) return reject("دوباره وارد شو.",401);
      const user = await verifiedGoogleUser(clean(body.googleToken,8192));
      if (!user) return reject("ابتدا با گوگل هویتت را تأیید کن.",401);
      const authId = user.id;
      const action = path === "/register" ? "register" : path === "/recover-key" ? "recover_key" : "link_email";
      const credential = path === "/link-email" ? await hash(token) : "";
      const result = await rpc(action,credential,{groupHash:await hash(groupKey),codeHash:await hash(key),name,authId});
      return result.status ? reject(result.message,result.status) : send({});
    }
    if (!/^[a-f0-9]{64}$/.test(token)) return reject("دوباره وارد شو.",401);
    const credential = await hash(token);
    if (get && path === "/manage") {
      const result = await rpc("manage",credential);
      return result.status ? reject(result.message,result.status) : send(result);
    }
    if (post && path === "/manage/close") {
      const result = await rpc("close_group",credential);
      return result.status ? reject(result.message,result.status) : send(result);
    }
    const approval = post ? path.match(/^\/manage\/members\/([a-f0-9-]+)\/(approve|decline|remove)$/) : null;
    if (approval) {
      const result = await rpc(approval[2] === "approve" ? "approve_member" : approval[2] === "decline" ? "decline_member" : "remove_member",credential,{id:approval[1]});
      return result.status ? reject(result.message,result.status) : send(result);
    }
    const review = path.match(/^\/review\/([\w-]+)$/);
    let result;
    if (get && path === "/group") result = await rpc("group",credential);
    else if (post && path === "/logout") result = await rpc("logout",credential);
    else if (post && path === "/consent") result = await rpc("consent",credential,
      {options:allowedConsent.filter(c => Array.isArray(body.options) && body.options.includes(c))});
    else if ((get && path === "/report") || (post && path === "/report/analysis")) result = await rpc("report",credential);
    else if (review && get) result = await rpc("review_form",credential,{id:review[1]});
    else if (review && post) {
      const answers = body.answers ?? {};
      if (typeof answers !== "object" || Array.isArray(answers)) return reject("پاسخ نامعتبر است.",400);
      result = await rpc("review_submit",credential,{id:review[1],answers,questionIds,
        appreciation:clean(body.appreciation,400),change:clean(body.change,400)});
    } else return reject("صفحه پیدا نشد.",404);
    if (result.status) return reject(result.message,result.status);
    if (post && path === "/report/analysis") return await analyze(credential,result);
    if (result.categories && result.consent) {
      const selected = categories.filter(c => result.categories.includes(c.id) || (["style","politics"].includes(c.id) && result.consent.includes(c.id)));
      if (path === "/report") {
        const cached = await analysisCache("get",credential).catch(() => null);
        return send({name:result.name,analysis:cached?.summary ?? null,
          analysisAvailable:!!openAIKey && analysisInput(result).length >= 2,
        report:selected.map(c => ({...c,items:c.items.map(q => ({...q,...(result.totals[q.id] ?? {score:null,count:null})}))})),
        comments:{appreciation:[],change:[],...result.comments}});
      }
      return send({name:result.name,categories:selected,text:result.consent.includes("text")});
    }
    return send(result);
  } catch {
    return reject("خطایی رخ داد. دوباره تلاش کن.",500);
  }
});
