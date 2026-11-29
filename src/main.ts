import { ChangeDetectionStrategy, Component, signal, provideZonelessChangeDetection } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';

type View = 'welcome' | 'dashboard' | 'entry' | 'owner-login' | 'create' | 'group' | 'review' | 'report' | 'manage' | 'register';
type Question = { id: string; prompt: string; scale: 'frequency' | 'extent' };
type Category<T = Question> = { id: string; title: string; items: T[] };
type Friend = { id: string; name: string; done: number };
type Group = { id: string; name: string; open: boolean; deadline: number };
type AccountGroup = Group & {owner:boolean; membership:'approved'|'pending'|'declined'|null; feedbackCount:number|null};
type Dashboard = {name:string; groups:AccountGroup[]};
type GroupPage = Group & { me: string; consent: string[]; canChangeConsent: boolean; emailLinked?: boolean; friends: Friend[] };
type Form = { name: string; categories: Category[]; text: boolean };
type Report = { analysis?: string | null; analysisAvailable?: boolean; name: string; report: Category<Question & { score: number | null; count: number | null }>[]; comments: Record<string, string[]> };
type ManagedGroup = Group & { members: (Pick<Friend, 'id' | 'name'> & {approved:boolean;declined:boolean;joinedAt:number|null})[] };

@Component({
  selector: 'derang-app',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.html',
})
class App {
  readonly view = signal<View>('welcome');
  readonly dashboard = signal<Dashboard | null>(null);
  private accountToken = sessionStorage.getItem('derang-account-token') ?? '';
  get inAccount() { return !!this.accountToken; }
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly group = signal<GroupPage | null>(null);
  readonly form = signal<Form | null>(null);
  readonly report = signal<Report | null>(null);
  readonly managed = signal<ManagedGroup | null>(null);
  readonly categories = signal<{id: string; title: string}[]>([]);
  readonly groupKey = signal(sessionStorage.getItem('derang-group-key') ?? '');
  readonly ownerKey = signal('');
  readonly answers = signal<Record<string, number>>({});
  readonly step = signal(0);
  readonly consent = signal<string[]>([]);
  readonly extras = signal<string[]>([]);
  readonly registrationKey = signal('');
  readonly registered = signal(false);
  readonly googleEnabled = signal<boolean | null>(null);
  readonly identityMode = signal<'register' | 'recover' | 'link'>('register');

  readonly registeredGroup = signal('');
  private readonly inviteParams = new URLSearchParams(location.hash.slice(1));
  invitedGroup = this.inviteParams.get('group') ?? '';
  readonly configured = signal<boolean | null>(null);
  readonly options = ['style','politics','text'];
  readonly optionLabels = ['ظاهر و زبان بدن','گفت‌وگوهای سیاسی','بازخورد نوشتاری'];
  readonly labels = {
    extent: ['خیلی کم','کم','متوسط','زیاد','خیلی زیاد'],
    frequency: ['هرگز','به‌ندرت','گاهی','اغلب','تقریباً همیشه'],
  };
  readonly format = new Intl.NumberFormat('fa-IR');
  readonly dates = new Intl.DateTimeFormat('fa-IR', {dateStyle:'medium', timeStyle:'short', timeZone:'Asia/Tehran'});
  appreciation = '';
  change = '';
  private apiBase = '';
  private token = sessionStorage.getItem('derang-group-session') ?? '';
  private target = '';
  private readonly init = fetch(new URL('config.json', document.baseURI), {cache:'no-store'})
    .then(response => response.json())
    .then((config: { apiBase?: string }) => {
      this.apiBase = config.apiBase?.replace(/\/$/, '') ?? '';
      this.configured.set(!!this.apiBase);
      if (!this.apiBase) return;
      return fetch(this.apiBase + '/membership-config', {cache:'no-store'})
        .then(response => response.ok ? response.json() : null)
        .then(config => this.googleEnabled.set(config ? config.googleEnabled === true : null))
        .catch(() => this.googleEnabled.set(null));
    })
    .catch(() => this.configured.set(false));

  constructor() {
    const url = new URL(location.href);
    const callback = url.searchParams.has('code') || url.searchParams.has('error');
    const saved = sessionStorage.getItem('derang-google-flow');
    if (callback && saved) {
      sessionStorage.removeItem('derang-google-flow');
      const code = url.searchParams.get('code');
      history.replaceState(null, '', location.pathname);
      this.view.set('register');
      void this.task(async () => {
        const state: {mode:'register' | 'recover' | 'link' | 'account'; name:string; groupKey:string; verifier:string} = JSON.parse(saved);
        if (state.mode !== 'account') this.identityMode.set(state.mode);
        else this.view.set('welcome');
        this.invitedGroup = state.groupKey;
        if (!code) throw new Error('ورود با گوگل کامل نشد. دوباره تلاش کن.');
        const {accessToken} = await this.request<{accessToken:string}>('/membership-google-session', {code,verifier:state.verifier});
        if (state.mode === 'account') {
          this.accountToken = accessToken;
          sessionStorage.setItem('derang-account-token',accessToken);
          await this.openDashboard();
        } else {
          await this.finishIdentityFlow({mode:state.mode,name:state.name,groupKey:state.groupKey},accessToken);
        }
      });
      return;
    }
    if (this.inAccount) { void this.task(() => this.openDashboard()); return; }
    if (this.invitedGroup) return;
    if (this.token) void this.task(async () => {
      if (sessionStorage.getItem('derang-group-role') === 'owner') await this.openManage();
      else await this.openGroup();
    });
  }

  private async request<T>(path: string, body?: object): Promise<T> {
    await this.init;
    if (!this.apiBase) throw new Error('اتصال سرور هنوز تنظیم نشده است.');
    const response = await fetch(this.apiBase + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(body === undefined ? {} : {'Content-Type':'application/json'}), ...(this.token ? {Authorization:'Bearer ' + this.token} : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.status === 401 && path === '/account') this.signOutAccount();
    else if (response.status === 401 && this.view() !== 'register' && !path.startsWith('/access/')) this.clear();
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(result?.message ?? 'سرور در دسترس نیست.');
    return result as T;
  }

  private async task(action: () => Promise<void>) {
    if (this.busy()) return;
    this.error.set('');
    this.notice.set('');
    this.busy.set(true);
    try { await action(); }
    catch (error) { this.error.set(error instanceof TypeError ? 'ارتباط با سرور برقرار نشد.' : (error as Error).message); }
    finally { this.busy.set(false); }
  }

  show(view: View) {
    this.error.set('');
    this.notice.set('');
    this.view.set(view);
  }
  login(event: Event, type: 'member' | 'owner') {
    event.preventDefault();
    const fields = new FormData(event.target as HTMLFormElement);
    void this.task(async () => {
      const result = await this.request<{token:string}>('/access/' + type, Object.fromEntries(fields));
      this.setSession(result.token, type, String(fields.get('groupKey')).replace(/[\s-]/g, '').toUpperCase());
      if (type === 'owner') await this.openManage();
      else await this.openGroup();
    });
  }
  private setSession(token: string, role: 'member' | 'owner', groupKey: string) {
    this.token = token;
    this.groupKey.set(groupKey);
    sessionStorage.setItem('derang-group-session', token);
    sessionStorage.setItem('derang-group-role', role);
    sessionStorage.setItem('derang-group-key', groupKey);
  }
  openCreate() {
    void this.task(async () => {
      this.categories.set(await this.request<{id:string;title:string}[]>('/categories'));
      this.show('create');
    });
  }
  private clear() {
    this.token = '';
    sessionStorage.removeItem('derang-group-session');
    sessionStorage.removeItem('derang-group-role');
    this.group.set(null);
    this.managed.set(null);
    this.extras.set([]);
    this.ownerKey.set('');
    this.groupKey.set('');
    sessionStorage.removeItem('derang-group-key');
    this.report.set(null);
    this.form.set(null);
    this.answers.set({});
    this.show(this.inAccount ? 'dashboard' : 'welcome');
  }
  logout() { void this.task(async () => { try { await this.request('/logout', {}); } finally { this.clear(); } }); }

  private async openGroup() {
    const group = await this.request<GroupPage>('/group');
    this.group.set(group);
    this.consent.set(group.consent);
    this.show('group');
  }
  backToGroup() { void this.task(() => this.openGroup()); }
  private async openManage() {
    const group = await this.request<Omit<ManagedGroup,'members'> & {members:(Omit<ManagedGroup['members'][number],'joinedAt'> & {joinedAt:string|null})[]}>('/manage');
    this.managed.set({...group,members:group.members.map(person => ({...person,joinedAt:person.joinedAt ? Date.parse(person.joinedAt) : null}))});
    this.show('manage');
  }
  refreshManage() { void this.task(() => this.openManage()); }
  toggle(list: 'extras' | 'consent', id: string, selected: boolean) {
    this[list].update(value => selected ? [...new Set([...value,id])] : value.filter(entry => entry !== id));
  }
  saveConsent() {
    void this.task(async () => {
      await this.request('/consent', {options: this.consent()});
      await this.openGroup();
      this.notice.set('ترجیحاتت ذخیره شد.');
    });
  }
  startReview(id: string) {
    void this.task(async () => {
      this.form.set(await this.request<Form>('/review/' + id));
      this.target = id;
      this.step.set(0);
      this.answers.set({});
      this.appreciation = '';
      this.change = '';
      this.show('review');
    });
  }
  rate(id: string, score: number) { this.answers.update(answers => ({...answers, [id]: score})); }
  move(step: number) { this.step.set(step); document.getElementById('review-title')?.focus(); }
  submitReview() {
    void this.task(async () => {
      const answers = Object.fromEntries(Object.entries(this.answers()).filter(([,score]) => score > 0));
      await this.request('/review/' + this.target, {answers, appreciation:this.appreciation, change:this.change});
      await this.openGroup();
      this.notice.set('بازخوردت ثبت شد.');
    });
  }
  openReport() {
    void this.task(async () => { this.report.set(await this.request<Report>('/report')); this.show('report'); });
  }
  generateAnalysis() {
    void this.task(async () => {
      const {summary} = await this.request<{summary:string}>('/report/analysis', {});
      this.report.update(report => report ? {...report, analysis:summary} : report);
    });
  }

  createGroup(event: Event) {
    event.preventDefault();
    const fields = new FormData(event.target as HTMLFormElement);
    const deadline = Date.parse(String(fields.get('deadline')));
    void this.task(async () => {
      const details =
        {name:fields.get('name'), deadline, categories:this.extras()};
      const result = this.inAccount
        ? await this.account<{token:string;groupKey:string;ownerKey:string}>('create',details)
        : await this.request<{token:string;groupKey:string;ownerKey:string}>('/groups',details);
      this.setSession(result.token, 'owner', result.groupKey);
      this.ownerKey.set(result.ownerKey);
      this.extras.set([]);
      this.show('manage');
      await this.openManage();
    });
  }
  startIdentityFlow(mode: 'register' | 'recover' | 'link') {
    this.identityMode.set(mode);
    this.registered.set(false);
    this.registrationKey.set('');
    this.show('register');
  }
  leaveRegistration() {
    this.identityMode.set('register');
    history.replaceState(null, '', location.pathname + location.search);
    this.invitedGroup = '';
    this.registrationKey.set('');
    this.registered.set(false);
    if (sessionStorage.getItem('derang-group-role') === 'owner' && this.token) this.refreshManage();
    else if (this.token) this.backToGroup();
    else if (this.inAccount) this.refreshDashboard();
    else this.show('welcome');
  }
  register(event: Event) {
    event.preventDefault();
    const fields = new FormData(event.target as HTMLFormElement);
    const mode = this.identityMode();
    const groupKey = String(fields.get('groupKey') ?? '').trim().toUpperCase();
    const name = String(fields.get('name') ?? '').trim();
    if (mode !== 'link' && !/^[0-9A-F]{24}$/.test(groupKey)) {
      this.error.set('کلید گروه معتبر نیست.');
      return;
    }
    void this.task(() => this.launchGoogle(mode,name,groupKey));
  }
  signInGoogle() { void this.task(() => this.launchGoogle('account','',this.invitedGroup)); }
  private account<T>(action: string, fields: object = {}) {
    return this.request<T>('/account',{...fields,action,googleToken:this.accountToken});
  }
  private async openDashboard() {
    const page = await this.account<Dashboard>('list');
    this.dashboard.set(page);
    this.show('dashboard');
  }
  refreshDashboard() { void this.task(() => this.openDashboard()); }
  signOutAccount() {
    this.accountToken = '';
    sessionStorage.removeItem('derang-account-token');
    this.dashboard.set(null);
    this.clear();
  }
  backToDashboard() {
    void this.task(async () => {
      if (this.token) await this.request('/logout', {}).catch(() => undefined);
      this.clear();
      await this.openDashboard();
    });
  }
  joinFromDashboard(event: Event) {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    const fields = new FormData(form);
    void this.task(async () => {
      await this.account('join',Object.fromEntries(fields));
      this.invitedGroup = '';
      form.reset();
      await this.openDashboard();
      this.notice.set('درخواست عضویت ثبت شد. منتظر تأیید مدیر گروه بمان.');
    });
  }
  openAccountGroup(id: string, role: 'member' | 'owner', report = false) {
    void this.task(async () => {
      if (this.token) await this.request('/logout', {}).catch(() => undefined);
      const result = await this.account<{token:string;groupKey:string}>('open',{id,role});
      this.ownerKey.set('');
      this.setSession(result.token,role,result.groupKey);
      if (role === 'owner') await this.openManage();
      else if (report) {
        this.report.set(await this.request<Report>('/report'));
        this.show('report');
      } else await this.openGroup();
    });
  }
  private async launchGoogle(mode: 'account' | 'register' | 'recover' | 'link', name: string, groupKey: string) {
      const verifier = this.randomHex(32);
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
      const challenge = btoa(String.fromCharCode(...digest)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
      sessionStorage.setItem('derang-google-flow', JSON.stringify({mode,name,groupKey,verifier}));
      const url = new URL('https://ztcqpybmrzdlhxdrldfc.supabase.co/auth/v1/authorize');
      url.search = new URLSearchParams({provider:'google',redirect_to:'https://rashedbayani.github.io/derang/',
        code_challenge:challenge,code_challenge_method:'s256'}).toString();
      location.assign(url.href);
  }
  private randomHex(size: number) {
    return Array.from(crypto.getRandomValues(new Uint8Array(size)), byte => byte.toString(16).padStart(2,'0')).join('');
  }
  private async finishIdentityFlow(state: {mode:'register' | 'recover' | 'link'; name:string; groupKey:string}, googleToken: string) {
    const {mode,name,groupKey} = state;
    const path = mode === 'recover' ? '/recover-key' : mode === 'link' ? '/link-email' : '/register';
    const key = this.randomHex(16).toUpperCase();
    await this.request(path,{name,groupKey,key,googleToken});
    if (mode === 'link') {
      await this.openGroup();
      this.notice.set('حساب گوگل برای بازیابی ثبت شد.');
      return;
    }
    this.registrationKey.set(key);
    this.registeredGroup.set(groupKey);
    this.registered.set(true);
  }
  inviteLink() {
    const url = new URL(document.baseURI);
    url.hash = new URLSearchParams({group:this.groupKey()}).toString();
    return url.href;
  }
  decideMembership(id: string, decision: 'approve' | 'decline' | 'remove') {
    if (decision === 'remove' && !confirm('دسترسی این عضو قطع شود؟ بازخوردهای قبلی در گزارش‌ها باقی می‌مانند.')) return;
    if (decision === 'decline' && !confirm('درخواست عضویت رد شود؟')) return;
    void this.task(async () => {
      await this.request('/manage/members/' + id + '/' + decision, {});
      await this.openManage();
      this.notice.set(decision === 'approve' ? 'عضویت تأیید شد.' : decision === 'decline' ? 'درخواست عضویت رد شد.' : 'دسترسی عضو قطع شد.');
    });
  }
  copyKey(key: string) {
    void this.task(async () => { await navigator.clipboard.writeText(key); this.notice.set('کلید کپی شد.'); });
  }
  closeGroup() {
    if (!confirm('دوره بسته شود و گزارش‌ها منتشر شوند؟')) return;
    void this.task(async () => { await this.request('/manage/close', {}); await this.openManage(); });
  }
}
bootstrapApplication(App, {providers:[provideZonelessChangeDetection()]}).catch(console.error);
