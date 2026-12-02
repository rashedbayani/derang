import { ChangeDetectionStrategy, Component, computed, ElementRef, signal, viewChild, provideZonelessChangeDetection } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { MagnetLines } from './magnet-lines';

import { readRoute, routeHash, type View, type Route } from './routes';
type Question = { id: string; prompt: string; scale: 'frequency' | 'extent' };
type Category<T = Question> = { id: string; title: string; items: T[] };
type Friend = { id: string; name: string; done: number };
type Group = { id: string; name: string; open: boolean; deadline: number };
type AccountGroup = Group & {owner:boolean; membership:'approved'|'pending'|'declined'|null; feedbackCount:number|null};
type Dashboard = {name:string; groups:AccountGroup[]};
type PublicPost = {id:string;body:string;popularity?: 1 | 2 | 3};
type HabitTab = 'feed' | 'mine' | 'moderation';
type Reaction = 'same' | 'odd' | 'relate' | 'try';
type HabitPost = {
  id:string; body:string; status:'pending'|'approved'|'declined'; mine:boolean;
  reaction:Reaction|null; results:Record<Reaction,number>|null;
};
type HabitPage = {posts:HabitPost[]; moderator:boolean};
type GroupPage = Group & { me: string; consent: string[]; canChangeConsent: boolean; emailLinked?: boolean; friends: Friend[] };
type Form = { name: string; categories: Category[]; text: boolean };
type Report = { analysis?: string | null; analysisAvailable?: boolean; name: string; report: Category<Question & { score: number | null; count: number | null }>[]; comments: Record<string, string[]> };
type ManagedGroup = Group & { members: (Pick<Friend, 'id' | 'name'> & {approved:boolean;declined:boolean;joinedAt:number|null})[] };

@Component({
  selector: 'derang-app',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.html',
  imports: [MagnetLines],
})
class App {
  readonly heroPortraitRings = [
    [1, 2, 4, 5],
    [7, 9, 3, 11, 6, 8],
    [10, 4, 1, 12, 9, 5, 2, 11],
  ];
  readonly heroFaces = signal<Partial<Record<number, string>>>({});
  private heroFacesRequested = false;

  private loadHeroFaces() {
    this.heroFacesRequested = true;
    const available = Array.from({length: 59}, (_, index) => index + 1);
    const ids = new Set(this.heroPortraitRings.flat());
    for (const id of ids) {
      const index = Math.floor(Math.random() * available.length);
      const [face] = available.splice(index, 1);
      void this.loadHeroFace(id, face);
    }
  }

  private async loadHeroFace(id: number, face: number) {
    let source: string | undefined;
    try {
      const response = await fetch(`https://narkis.ai/api/avatar?img=${face}&size=160&format=webp`, {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(6000),
      });
      if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) return;
      source = URL.createObjectURL(await response.blob());
      const image = new Image();
      image.src = source;
      await image.decode();
      const portrait = source;
      this.heroFaces.update(faces => ({...faces, [id]: portrait}));
    } catch {
      if (source) URL.revokeObjectURL(source);
      // The bundled portrait stays visible when the provider is unavailable.
    }
  }

  readonly view = signal<View>('welcome');
  readonly publicPreview = signal<PublicPost[] | null>(null);
  private readonly postDialog = viewChild.required<ElementRef<HTMLDialogElement>>('postDialog');
  readonly focusedPost = signal<PublicPost | null>(null);
  readonly focusedHabit = signal<HabitPost | null>(null);
  readonly postNotice = signal('');
  readonly wallPaused = signal(false);
  readonly driftColumns = computed(() => {
    const posts = this.publicPreview() ?? [];
    if (!posts.length) return [];
    const count = Math.min(5, Math.max(3, posts.length));
    const shuffle = (items: readonly PublicPost[]) => {
      const shuffled = [...items];
      for (let index = shuffled.length - 1; index > 0; index--) {
        const other = Math.floor(Math.random() * (index + 1));
        [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
      }
      return shuffled;
    };

    const starters = shuffle(posts);
    return Array.from({length: count}, (_, column) => {
      const first = starters[column % starters.length];
      const cycle = [first, ...shuffle(posts.filter(post => post.id !== first.id))];
      // Repeat full cycles so short columns still cover the animated viewport.
      return Array.from({length: Math.ceil(6 / cycle.length) * cycle.length}, (_, index) =>
        cycle[index % cycle.length]);
    });
  });
  moveDriftWall(event: PointerEvent, wall: HTMLElement) {
    if (event.pointerType !== 'mouse') return;
    const rect = wall.getBoundingClientRect();
    wall.style.setProperty('--pointer-x', ((event.clientX - rect.left) / rect.width - .5) * 5 + 'deg');
    wall.style.setProperty('--pointer-y', ((event.clientY - rect.top) / rect.height - .5) * -5 + 'deg');
  }
  resetDriftWall(wall: HTMLElement) {
    wall.style.removeProperty('--pointer-x');
    wall.style.removeProperty('--pointer-y');
  }
  readonly previewUnavailable = signal(false);
  readonly publicPosts = signal<PublicPost[]>([]);
  readonly publicPage = signal(0);
  readonly morePublicPosts = signal(false);
  readonly habits = signal<HabitPost[]>([]);
  readonly habitTab = signal<HabitTab>('feed');
  readonly habitPage = signal(0);
  readonly moreHabits = signal(false);
  readonly habitModerator = signal(false);
  readonly habitOptions: {id:Reaction; label:string}[] = [
    {id:'same',label:'منم همین‌طورم'},
    {id:'odd',label:'برام غیرمعمول بود'},
    {id:'relate',label:'انجامش نمی‌دم، ولی درکش می‌کنم'},
    {id:'try',label:'جالبه، منم امتحانش می‌کنم'},
  ];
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
  invitedGroup = readRoute(location.hash).invite ?? '';
  private currentGroupId = sessionStorage.getItem('derang-route-group') ?? '';
  private restoringRoute = false;
  private pendingRoute: string | null = null;
  private renderedHash = location.hash;
  readonly configured = signal<boolean | null>(null);
  readonly options = ['style','politics','text'];
  readonly optionLabels = ['ظاهر و زبان بدن','گفت‌وگوهای سیاسی','بازخورد نوشتاری'];
  readonly labels = {
    extent: ['خیلی کم','کم','متوسط','زیاد','خیلی زیاد'],
    frequency: ['هرگز','به‌ندرت','گاهی','اغلب','تقریباً همیشه'],
  };
  readonly format = new Intl.NumberFormat('fa-IR');
  readonly formatPercent = new Intl.NumberFormat('fa-IR',{style:'percent',maximumFractionDigits:0});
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
    const onNavigation = () => {
      if (location.hash !== this.renderedHash) this.navigateFromHash(location.hash);
    };
    window.addEventListener('popstate', onNavigation);
    window.addEventListener('hashchange', onNavigation);
    const url = new URL(location.href);
    const callback = url.searchParams.has('code') || url.searchParams.has('error');
    const saved = sessionStorage.getItem('derang-google-flow');
    if (callback && saved) {
      sessionStorage.removeItem('derang-google-flow');
      const code = url.searchParams.get('code');
      history.replaceState(null, '', location.pathname);
      this.view.set('register');
      void this.task(async () => {
        const state: {mode:'register' | 'recover' | 'link' | 'account'; name:string; groupKey:string; verifier:string; post?:PublicPost; postsPage?:number} = JSON.parse(saved);
        if (state.mode !== 'account') this.identityMode.set(state.mode);
        else this.view.set('welcome');
        this.invitedGroup = state.groupKey;
        if (!code) throw new Error('ورود با گوگل کامل نشد. دوباره تلاش کن.');
        const {accessToken} = await this.request<{accessToken:string}>('/membership-google-session', {code,verifier:state.verifier});
        if (state.mode === 'account') {
          this.accountToken = accessToken;
          sessionStorage.setItem('derang-account-token',accessToken);
          this.show('welcome');
          if (state.post) {
            if (state.postsPage !== undefined) await this.loadPublicPosts(state.postsPage);
            this.presentPost(state.post);
            await this.refreshFocusedHabit(state.post.id);
          }
        } else {
          await this.finishIdentityFlow({mode:state.mode,name:state.name,groupKey:state.groupKey},accessToken);
        }
      });
      return;
    }
    this.navigateFromHash(location.hash);
  }

  private navigateFromHash(hash: string) {
    if (this.busy()) {
      this.pendingRoute = hash;
      return;
    }
    const route = readRoute(hash);
    void this.task(async () => {
      this.restoringRoute = true;
      this.renderedHash = hash;
      try {
        await this.loadRoute(route);
      } catch (error) {
        if (this.inAccount && this.dashboard()) this.show('dashboard');
        else if (this.token) this.show('entry');
        else this.show('welcome');
        throw error;
      } finally {
        this.restoringRoute = false;
      }
    });
  }

  private async loadRoute(route: Route) {
    if (route.view === 'welcome' || route.view === 'dashboard') this.invitedGroup = route.invite ?? '';
    switch (route.view) {
      case 'welcome':
        this.show('welcome');
        return;
      case 'entry':
      case 'owner-login':
        this.show(route.view);
        return;
      case 'posts':
        await this.loadPublicPosts(route.page ?? 0);
        return;
      case 'habits':
        if (this.inAccount) await this.loadHabits('feed',0);
        else this.show('welcome');
        return;
      case 'dashboard':
        if (this.inAccount) await this.openDashboard();
        else this.show('welcome');
        return;
      case 'create':
        if (!this.inAccount) { this.show('welcome'); return; }
        await this.loadCategories();
        return;
      case 'register':
        if (route.mode === 'link' && (!this.token || sessionStorage.getItem('derang-group-role') !== 'member')) {
          this.show('entry');
          return;
        }
        this.identityMode.set(route.mode ?? 'register');
        this.registrationKey.set('');
        this.registered.set(false);
        this.show('register');
        return;
    }
    const id = route.groupId;
    if (!id) return;
    const role = route.view === 'manage' ? 'owner' : 'member';
    if (!this.token || this.currentGroupId !== id || sessionStorage.getItem('derang-group-role') !== role) {
      if (!this.inAccount) { this.show(role === 'owner' ? 'owner-login' : 'entry'); return; }
      await this.selectAccountGroup(id,role);
    }
    if (route.view === 'manage') await this.openManage();
    else if (route.view === 'report') await this.loadReport();
    else if (route.view === 'review' && route.reviewId) await this.loadReview(route.reviewId);
    else await this.openGroup();
  }

  private async request<T>(path: string, body?: object): Promise<T> {
    await this.init;
    if (!this.apiBase) throw new Error('اتصال سرور هنوز تنظیم نشده است.');
    const response = await fetch(this.apiBase + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(body === undefined ? {} : {'Content-Type':'application/json'}), ...(this.token ? {Authorization:'Bearer ' + this.token} : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.status === 401 && ['/account','/habits'].includes(path)) this.signOutAccount();
    else if (response.status === 401 && path === '/habits' && this.focusedPost()) {
      this.accountToken = '';
      sessionStorage.removeItem('derang-account-token');
      this.focusedHabit.set(null);
    }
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
    finally {
      this.busy.set(false);
      const pending = this.pendingRoute;
      this.pendingRoute = null;
      if (pending !== null) this.navigateFromHash(pending);
    }
  }

  show(view: View) {
    this.error.set('');
    this.notice.set('');
    const changed = this.view() !== view;
    this.view.set(view);
    if (changed) window.scrollTo(0,0);
    if (view === 'welcome' && !this.heroFacesRequested) this.loadHeroFaces();
    if (view === 'welcome' && this.publicPreview() === null && !this.previewUnavailable()) void this.loadPreview();
    if (this.pendingRoute !== null) return;
    const hash = routeHash({view,groupId:this.currentGroupId,reviewId:this.target,invite:this.invitedGroup,mode:this.identityMode(),page:this.publicPage()});
    if (location.hash !== hash) {
      const url = location.pathname + location.search + hash;
      if (this.restoringRoute) history.replaceState(null,'',url);
      else history.pushState(null,'',url);
    }
    this.renderedHash = hash;
  }
  login(event: Event, type: 'member' | 'owner') {
    event.preventDefault();
    const fields = new FormData(event.target as HTMLFormElement);
    void this.task(async () => {
      const result = await this.request<{token:string}>('/access/' + type, Object.fromEntries(fields));
      this.rememberGroup('');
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
  openCreate() { void this.task(() => this.loadCategories()); }
  private async loadCategories() {
    this.categories.set(await this.request<{id:string;title:string}[]>('/categories'));
    this.show('create');
  }
  private rememberGroup(id: string) {
    this.currentGroupId = id;
    if (id) sessionStorage.setItem('derang-route-group',id);
    else sessionStorage.removeItem('derang-route-group');
  }
  private clear(destination: View = this.inAccount ? 'dashboard' : 'welcome') {
    this.token = '';
    this.rememberGroup('');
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
    this.show(destination);
  }
  logout(destination: View = 'welcome') {
    void this.task(async () => {
      try { await this.request('/logout', {}); }
      finally { this.clear(destination); }
    });
  }

  private async openGroup() {
    const group = await this.request<GroupPage>('/group');
    this.group.set(group);
    this.rememberGroup(group.id);
    this.consent.set(group.consent);
    this.show('group');
  }
  backToGroup() { void this.task(() => this.openGroup()); }
  private async openManage() {
    const group = await this.request<Omit<ManagedGroup,'members'> & {members:(Omit<ManagedGroup['members'][number],'joinedAt'> & {joinedAt:string|null})[]}>('/manage');
    this.rememberGroup(group.id);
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
  startReview(id: string) { void this.task(() => this.loadReview(id)); }
  private async loadReview(id: string) {
    this.form.set(await this.request<Form>('/review/' + id));
    this.target = id;
    this.step.set(0);
    this.answers.set({});
    this.appreciation = '';
    this.change = '';
    this.show('review');
  }
  skipRating(id: string) {
    this.answers.update(answers => {
      const next = {...answers};
      if (next[id] === 0) delete next[id];
      else next[id] = 0;
      return next;
    });
  }
  showAccountNavigation() {
    return this.inAccount && ['dashboard','create','group','manage','report','habits'].includes(this.view());
  }
  focusMain() { document.getElementById('main-content')?.focus(); }
  focusJoin() {
    void this.task(async () => {
      if (this.view() !== 'dashboard') await this.openDashboard();
      requestAnimationFrame(() => document.getElementById('dashboard-group-key')?.focus());
    });
  }
  pendingReviews(group: GroupPage) { return group.friends.filter(friend => !friend.done).length; }
  receivedFeedback(page: Dashboard) { return page.groups.reduce((sum, group) => sum + (group.feedbackCount ?? 0), 0); }
  visibleResults(report: Report) {
    return report.report.reduce((sum, category) => sum + category.items.filter(item => item.score !== null).length, 0);
  }
  rate(id: string, score: number) { this.answers.update(answers => ({...answers, [id]: score})); }
  move(step: number) { this.step.set(step); document.getElementById('review-title')?.focus(); }
  submitReview() {
    void this.task(async () => {
      const answers = Object.fromEntries(Object.entries(this.answers()).filter(([,score]) => score > 0));
      await this.request('/review/' + this.target, {answers, appreciation:this.appreciation, change:this.change});
      await this.openGroup();
      this.notice.set('بازخوردت ثبت شد. ممنون که برای دوستت وقت گذاشتی.');
    });
  }
  openReport() { void this.task(() => this.loadReport()); }
  private async loadReport() {
    this.report.set(await this.request<Report>('/report'));
    this.show('report');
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
  dashboardLink() { return routeHash({view:'dashboard',invite:this.invitedGroup}); }
  signInGoogle() { void this.task(() => this.launchGoogle('account','',this.invitedGroup)); }
  private account<T>(action: string, fields: object = {}) {
    return this.request<T>('/account',{...fields,action,googleToken:this.accountToken});
  }
  private async loadPreview() {
    try {
      const posts = await this.request<PublicPost[]>('/public-posts');
      this.publicPreview.set(posts.slice(0,12));
    } catch { this.previewUnavailable.set(true); }
  }
  openPublicPosts(page = 0) { void this.task(() => this.loadPublicPosts(page)); }
  private async loadPublicPosts(page:number) {
    this.publicPage.set(page);
    this.publicPosts.set([]);
    this.morePublicPosts.set(false);
    this.show('posts');
    await this.refreshPublicPosts(page);
    window.scrollTo(0,0);
  }
  private async refreshPublicPosts(page:number) {
    const posts = await this.request<PublicPost[]>('/public-posts?page=' + page);
    this.publicPosts.set(posts.slice(0,12));
    this.morePublicPosts.set(posts.length > 12);
  }

  private habitRequest<T>(action:string, fields:object = {}) {
    return this.request<T>('/habits',{...fields,action,googleToken:this.accountToken});
  }
  openPost(post: PublicPost) {
    if (this.busy()) return;
    this.presentPost(post);
    if (this.inAccount) void this.task(() => this.refreshFocusedHabit(post.id));
  }
  private presentPost(post: PublicPost) {
    this.error.set('');
    this.postNotice.set('');
    this.focusedHabit.set(null);
    this.focusedPost.set(post);
    const dialog = this.postDialog().nativeElement;
    if (!dialog.open) dialog.showModal();
  }
  closePost() {
    this.postDialog().nativeElement.close();
  }
  clearFocusedPost() {
    this.focusedPost.set(null);
    this.focusedHabit.set(null);
    this.postNotice.set('');
    this.error.set('');
  }
  signInForPost(post: PublicPost) {
    void this.task(() => this.launchGoogle('account', '', this.invitedGroup, post));
  }
  private async refreshFocusedHabit(id: string) {
    for (let offset = 0; this.focusedPost()?.id === id; offset += 20) {
      const {posts} = await this.habitRequest<HabitPage>('list', {listing: 'feed', offset});
      if (this.focusedPost()?.id !== id) return;
      const match = posts.find(post => post.id === id);
      if (match) {
        this.focusedHabit.set(match);
        return;
      }
      if (posts.length <= 20) throw new Error('این نوشته دیگه در دسترس نیست.');
    }
  }
  voteOnFocusedPost(post: HabitPost, reaction: Reaction) {
    void this.task(async () => {
      await this.habitRequest('vote', {id: post.id, reaction});
      if (this.focusedPost()?.id !== post.id) return;
      this.focusedHabit.set({...post, reaction});
      this.postNotice.set('رأی‌ات ثبت شد.');
      await Promise.all([
        this.refreshFocusedHabit(post.id),
        this.view() === 'posts' ? this.refreshPublicPosts(this.publicPage()) : Promise.resolve(),
      ]);
    });
  }
  openHabits(tab:HabitTab = 'feed', page = 0) {
    void this.task(() => this.loadHabits(tab,page));
  }
  private async loadHabits(tab:HabitTab, page:number) {
    const result = await this.habitRequest<HabitPage>('list',{listing:tab,offset:page*20});
    this.habitTab.set(tab);
    this.habitPage.set(page);
    this.habitModerator.set(result.moderator);
    this.moreHabits.set(result.posts.length > 20);
    this.habits.set(result.posts.slice(0,20));
    this.show('habits');
  }
  publishHabit(event:Event) {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    const body = String(new FormData(form).get('body') ?? '').trim();
    if (!body) {
      this.error.set('اول عادتت رو بنویس.');
      return;
    }
    void this.task(async () => {
      await this.habitRequest('create',{body});
      form.reset();
      await this.loadHabits('mine',0);
      this.notice.set('نوشته‌ات ثبت شد و منتظر تأییده.');
    });
  }
  voteOnHabit(id:string,reaction:Reaction) {
    void this.task(async () => {
      await this.habitRequest('vote',{id,reaction});
      await this.loadHabits(this.habitTab(),this.habitPage());
      this.notice.set('رأی‌ات ثبت شد.');
    });
  }
  moderateHabit(id:string,decision:'approved'|'declined') {
    void this.task(async () => {
      await this.habitRequest('moderate',{id,decision});
      await this.loadHabits('moderation',0);
      this.notice.set(decision === 'approved' ? 'نوشته منتشر شد.' : 'نوشته رد شد.');
    });
  }
  reactionTotal(results:Record<Reaction,number>) {
    return Object.values(results).reduce((sum,value) => sum + value,0);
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
    this.habits.set([]);
    this.habitModerator.set(false);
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
      await this.selectAccountGroup(id, role);
      if (role === 'owner') await this.openManage();
      else if (report) await this.loadReport();
      else await this.openGroup();
    });
  }
  private async selectAccountGroup(id: string, role: 'member' | 'owner') {
    const previous = this.token;
    const result = await this.account<{token:string;groupKey:string}>('open',{id,role});
    if (previous) await this.request('/logout', {}).catch(() => undefined);
    this.ownerKey.set('');
    this.rememberGroup(id);
    this.setSession(result.token,role,result.groupKey);
  }
  private async launchGoogle(mode: 'account' | 'register' | 'recover' | 'link', name: string, groupKey: string, post?: PublicPost) {
      const verifier = this.randomHex(32);
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
      const challenge = btoa(String.fromCharCode(...digest)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
      sessionStorage.setItem('derang-google-flow', JSON.stringify({mode,name,groupKey,verifier,post,
      postsPage:post && this.view() === 'posts' ? this.publicPage() : undefined}));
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
    url.hash = routeHash({view:'welcome',invite:this.groupKey()});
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
