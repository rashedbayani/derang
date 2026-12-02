import assert from 'node:assert/strict';
import test from 'node:test';
import { readRoute, routeHash } from './routes.ts';

const group = '11111111-2222-3333-4444-555555555555';
const peer = '22222222-3333-4444-5555-666666666666';
const invite = 'ABCDEF123456ABCDEF123456';

test('old invitation links and the new join path preserve the group key', () => {
  assert.deepEqual(readRoute('#group=' + invite), {view:'welcome',invite});
  assert.deepEqual(readRoute('#/join?group=' + invite), {view:'welcome',invite});
  assert.deepEqual(readRoute('#/dashboard?group=' + invite), {view:'dashboard',invite});
});

test('group, management, report and review paths preserve their IDs', () => {
  for (const view of ['group','manage','report','review']) {
    const route = {view,groupId:group,...(view === 'review' ? {reviewId:peer} : {})};
    assert.deepEqual(readRoute(routeHash(route)),route);
  }
});

test('unknown paths fall back to the homepage', () => {
  for (const hash of ['#/groups/bad-id', '#/groups/' + group + '/unknown', '#/groups/' + group + '/review/invalid']) {
    assert.deepEqual(readRoute(hash),{view:'welcome'});
  }
});

test('the anonymous habits feed has a shareable route', () => {
  assert.deepEqual(readRoute(routeHash({view:'habits'})),{view:'habits'});
});

test('public posts support pagination and sanitize invalid page numbers', () => {
  assert.deepEqual(readRoute(routeHash({view:'posts',page:2})),{view:'posts',page:2});
  assert.deepEqual(readRoute('#/posts?page=-1'),{view:'posts',page:0});
  assert.deepEqual(readRoute('#/posts'),{view:'posts',page:0});
});
