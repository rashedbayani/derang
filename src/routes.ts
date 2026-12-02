export type View = 'welcome' | 'dashboard' | 'entry' | 'owner-login' | 'create' | 'group' | 'review' | 'report' | 'manage' | 'register' | 'habits' | 'posts';
export type IdentityMode = 'register' | 'recover' | 'link';

export type Route = {
  view: View;
  groupId?: string;
  reviewId?: string;
  invite?: string;
  mode?: IdentityMode;
  page?: number;
};

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const groupKey = /^[a-f0-9]{24}$/i;

export function readRoute(hash: string): Route {
  const fragment = hash.replace(/^#/, '');
  const legacy = new URLSearchParams(fragment).get('group');
  if (!fragment.startsWith('/') && legacy && groupKey.test(legacy)) return {view:'welcome',invite:legacy};
  const [path,query] = fragment.split('?',2);
  const invite = new URLSearchParams(query).get('group') ?? '';
  switch (path) {
    case '/posts': {
      const page = Number(new URLSearchParams(query).get('page') ?? 0);
      return {view:'posts',page:Number.isSafeInteger(page) && page >= 0 && page <= 10000 ? page : 0};
    }
    case '/habits': return {view:'habits'};
    case '/dashboard': return {view:'dashboard',invite:groupKey.test(invite) ? invite : undefined};
    case '/join': return {view:'welcome',invite:groupKey.test(invite) ? invite : undefined};
    case '/sign-in/keys': return {view:'entry'};
    case '/sign-in/management': return {view:'owner-login'};
    case '/recover-key': return {view:'register',mode:'recover'};
    case '/link-account': return {view:'register',mode:'link'};
    case '/groups/new': return {view:'create'};
  }
  const [root,group,screen,recipient,...rest] = path.split('/').slice(1);
  if (root !== 'groups' || !uuid.test(group ?? '') || rest.length) return {view:'welcome'};
  if (!screen) return {view:'group',groupId:group};
  if (screen === 'manage' && !recipient) return {view:'manage',groupId:group};
  if (screen === 'report' && !recipient) return {view:'report',groupId:group};
  if (screen === 'review' && uuid.test(recipient ?? '')) return {view:'review',groupId:group,reviewId:recipient};
  return {view:'welcome'};
}

export function routeHash(route: Route): string {
  const invite = route.invite && groupKey.test(route.invite) ? '?group=' + route.invite : '';
  switch (route.view) {
    case 'welcome': return invite ? '#/join' + invite : '';
    case 'posts': return '#/posts' + (route.page ? '?page=' + route.page : '');
    case 'habits': return '#/habits';
    case 'dashboard': return '#/dashboard' + invite;
    case 'entry': return '#/sign-in/keys';
    case 'owner-login': return '#/sign-in/management';
    case 'create': return '#/groups/new';
    case 'register': return route.mode === 'link' ? '#/link-account' : '#/recover-key';
    case 'group':
    case 'manage':
    case 'review':
    case 'report': {
      if (!route.groupId) return '';
      const base = '#/groups/' + route.groupId;
      if (route.view === 'group') return base;
      if (route.view === 'review') return base + '/review/' + route.reviewId;
      return base + '/' + route.view;
    }
  }
}
