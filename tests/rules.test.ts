// Security-rules tests. Run with `npm run test:rules` (starts the Firestore emulator).
import { readFileSync } from 'node:fs';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  Timestamp,
  doc,
  getDoc,
  getDocs,
  collection,
  query,
  where,
  serverTimestamp,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { deleteObject, getBytes, ref, uploadBytes, type FirebaseStorage } from 'firebase/storage';

let env: RulesTestEnvironment;

const users = {
  dad: { uid: 'dad', email: 'dad@example.com' },
  daughter: { uid: 'daughter', email: 'kid@example.com' },
  son: { uid: 'son', email: 'son@example.com' },
  neighbor: { uid: 'neighbor', email: 'neighbor@example.com' },
  stranger: { uid: 'stranger', email: 'stranger@example.com' },
};
type Who = keyof typeof users;

function db(who: Who): Firestore {
  const u = users[who];
  return env.authenticatedContext(u.uid, { email: u.email }).firestore() as unknown as Firestore;
}
const anon = () => env.unauthenticatedContext().firestore() as unknown as Firestore;

const inDays = (d: number) => Timestamp.fromMillis(Date.now() + d * 86400000);

async function foundFamily(who: Who, fid: string) {
  const d = db(who);
  const b = writeBatch(d);
  b.set(doc(d, 'families', fid), {
    name: 'משפחה', createdBy: users[who].uid, createdAt: serverTimestamp(), deptOrder: [],
  });
  b.set(doc(d, 'families', fid, 'members', users[who].uid), {
    role: 'admin', displayName: who, email: users[who].email, photoURL: '', joinedAt: serverTimestamp(),
  });
  return b.commit();
}

async function createInvite(who: Who, fid: string, code: string, role = 'member', days = 7) {
  const d = db(who);
  return setDoc(doc(d, 'invites', code), {
    familyId: fid, role, createdBy: users[who].uid, createdAt: serverTimestamp(),
    expiresAt: inDays(days), usedBy: null,
  });
}

async function requestToJoin(who: Who, fid: string, code: string, role = 'member') {
  const d = db(who);
  const b = writeBatch(d);
  b.update(doc(d, 'invites', code), { usedBy: users[who].uid });
  b.set(doc(d, 'families', fid, 'joinRequests', users[who].uid), {
    inviteCode: code, role, displayName: who, email: users[who].email, photoURL: '',
    status: 'pending', createdAt: serverTimestamp(),
  });
  return b.commit();
}

async function approve(admin: Who, fid: string, who: Who, role = 'member') {
  const d = db(admin);
  const b = writeBatch(d);
  b.update(doc(d, 'families', fid, 'joinRequests', users[who].uid), {
    status: 'approved', decidedBy: users[admin].uid, decidedAt: serverTimestamp(),
  });
  b.set(doc(d, 'families', fid, 'members', users[who].uid), {
    role, displayName: who, email: users[who].email, photoURL: '', joinedAt: serverTimestamp(),
  });
  return b.commit();
}

function item(who: Who, name: string) {
  return {
    name, norm: name, qty: '', category: 'אחר', checked: false, deleted: false,
    addedAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: users[who].uid,
  };
}

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-family',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
    storage: { rules: readFileSync('storage.rules', 'utf8') },
  });
});
afterAll(async () => env?.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  // Two separate families: ours (dad) and the neighbors'.
  await foundFamily('dad', 'levi');
  await foundFamily('neighbor', 'cohen');
  await setDoc(doc(db('dad'), 'families', 'levi', 'items', 'חלב'), item('dad', 'חלב'));
});

describe('shopping items', () => {
  it('only a recently deleted item can be removed for good, and only by the family', async () => {
    const ref = (u: Who) => doc(db(u), 'families', 'levi', 'items', 'חלב');
    await assertFails(deleteDoc(ref('dad')));
    await updateDoc(ref('dad'), { deleted: true, updatedBy: users.dad.uid });
    await assertFails(deleteDoc(ref('neighbor')));
    await assertSucceeds(deleteDoc(ref('dad')));
  });
});

describe('family separation', () => {
  it('a member reads their own family', async () => {
    await assertSucceeds(getDoc(doc(db('dad'), 'families', 'levi', 'items', 'חלב')));
  });
  it('another family cannot read, list or write our data', async () => {
    const n = db('neighbor');
    await assertFails(getDoc(doc(n, 'families', 'levi')));
    await assertFails(getDoc(doc(n, 'families', 'levi', 'items', 'חלב')));
    await assertFails(getDocs(collection(n, 'families', 'levi', 'items')));
    await assertFails(getDocs(collection(n, 'families', 'levi', 'members')));
    await assertFails(setDoc(doc(n, 'families', 'levi', 'items', 'x'), item('neighbor', 'x')));
    await assertFails(updateDoc(doc(n, 'families', 'levi', 'items', 'חלב'), { checked: true }));
  });
  it('signed-out users read nothing', async () => {
    await assertFails(getDoc(doc(anon(), 'families', 'levi')));
    await assertFails(getDoc(doc(anon(), 'families', 'levi', 'items', 'חלב')));
    await assertFails(getDoc(doc(anon(), 'invites', 'ABCDEF')));
  });
  it('nobody can take over an existing family by "founding" it again', async () => {
    await assertFails(foundFamily('stranger', 'levi'));
  });
  it('nobody can add themselves as a member directly', async () => {
    const s = db('stranger');
    await assertFails(setDoc(doc(s, 'families', 'levi', 'members', 'stranger'), {
      role: 'admin', displayName: 's', email: users.stranger.email, photoURL: '', joinedAt: serverTimestamp(),
    }));
  });
  it('users can only read their own profile', async () => {
    await assertSucceeds(setDoc(doc(db('dad'), 'users', 'dad'), { familyId: 'levi' }));
    await assertFails(getDoc(doc(db('stranger'), 'users', 'dad')));
    await assertFails(setDoc(doc(db('stranger'), 'users', 'dad'), { familyId: 'cohen' }));
  });
});

describe('joining: invite, request, approval', () => {
  it('full happy path', async () => {
    await assertSucceeds(createInvite('dad', 'levi', 'CODE01', 'child'));
    await assertSucceeds(requestToJoin('daughter', 'levi', 'CODE01', 'child'));
    // Pending: still no access.
    await assertFails(getDoc(doc(db('daughter'), 'families', 'levi', 'items', 'חלב')));
    await assertSucceeds(getDoc(doc(db('daughter'), 'families', 'levi', 'joinRequests', 'daughter')));
    await assertSucceeds(approve('dad', 'levi', 'daughter', 'child'));
    await assertSucceeds(getDoc(doc(db('daughter'), 'families', 'levi', 'items', 'חלב')));
  });
  it('only an admin can create invites', async () => {
    await assertFails(createInvite('stranger', 'levi', 'CODE02'));
    await assertFails(createInvite('neighbor', 'levi', 'CODE02'));
    // a regular member and a child cannot invite either
    await createInvite('dad', 'levi', 'CODE03', 'member');
    await requestToJoin('son', 'levi', 'CODE03', 'member');
    await approve('dad', 'levi', 'son', 'member');
    await assertFails(createInvite('son', 'levi', 'CODE04'));
  });
  it('invites cannot be listed by outsiders', async () => {
    await createInvite('dad', 'levi', 'CODE05');
    await assertFails(getDocs(query(collection(db('stranger'), 'invites'), where('familyId', '==', 'levi'))));
    await assertSucceeds(getDocs(query(collection(db('dad'), 'invites'), where('familyId', '==', 'levi'))));
  });
  it('an invite works only once', async () => {
    await createInvite('dad', 'levi', 'CODE06');
    await assertSucceeds(requestToJoin('son', 'levi', 'CODE06'));
    await assertFails(requestToJoin('stranger', 'levi', 'CODE06'));
  });
  it('an expired invite does not work', async () => {
    // Created valid, then the clock is simulated by writing an expired invite as admin-bypass.
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore() as unknown as Firestore, 'invites', 'OLD001'), {
        familyId: 'levi', role: 'member', createdBy: 'dad', createdAt: Timestamp.now(),
        expiresAt: Timestamp.fromMillis(Date.now() - 1000), usedBy: null,
      });
    });
    await assertFails(requestToJoin('son', 'levi', 'OLD001'));
  });
  it('a cancelled invite does not work', async () => {
    await createInvite('dad', 'levi', 'CODE07');
    await assertSucceeds(deleteDoc(doc(db('dad'), 'invites', 'CODE07')));
    await assertFails(requestToJoin('son', 'levi', 'CODE07'));
  });
  it('an invite cannot be used to request a higher role', async () => {
    await createInvite('dad', 'levi', 'CODE08', 'child');
    await assertFails(requestToJoin('daughter', 'levi', 'CODE08', 'admin'));
  });
  it('an invite for one family cannot be used to join another', async () => {
    await createInvite('neighbor', 'cohen', 'CODE09');
    await assertFails(requestToJoin('stranger', 'levi', 'CODE09'));
  });
  it('a requester cannot approve themselves', async () => {
    await createInvite('dad', 'levi', 'CODE10');
    await requestToJoin('stranger', 'levi', 'CODE10');
    const s = db('stranger');
    await assertFails(updateDoc(doc(s, 'families', 'levi', 'joinRequests', 'stranger'), {
      status: 'approved', decidedBy: 'stranger', decidedAt: serverTimestamp(),
    }));
    await assertFails(approve('stranger', 'levi', 'stranger'));
  });
  it('an admin cannot approve with a different role than invited', async () => {
    await createInvite('dad', 'levi', 'CODE11', 'child');
    await requestToJoin('daughter', 'levi', 'CODE11', 'child');
    await assertFails(approve('dad', 'levi', 'daughter', 'admin'));
  });
  it('a rejected requester gets no access and cannot be approved later', async () => {
    await createInvite('dad', 'levi', 'CODE12');
    await requestToJoin('stranger', 'levi', 'CODE12');
    await assertSucceeds(updateDoc(doc(db('dad'), 'families', 'levi', 'joinRequests', 'stranger'), {
      status: 'rejected', decidedBy: 'dad', decidedAt: serverTimestamp(),
    }));
    await assertFails(getDoc(doc(db('stranger'), 'families', 'levi', 'items', 'חלב')));
    await assertFails(approve('dad', 'levi', 'stranger'));
  });
  it('a member and a child cannot approve requests', async () => {
    await createInvite('dad', 'levi', 'CODE13', 'child');
    await requestToJoin('daughter', 'levi', 'CODE13', 'child');
    await approve('dad', 'levi', 'daughter', 'child');
    await createInvite('dad', 'levi', 'CODE14');
    await requestToJoin('stranger', 'levi', 'CODE14');
    await assertFails(approve('daughter', 'levi', 'stranger'));
  });
  it('a removed member loses access', async () => {
    await createInvite('dad', 'levi', 'CODE15');
    await requestToJoin('son', 'levi', 'CODE15');
    await approve('dad', 'levi', 'son');
    await assertSucceeds(getDoc(doc(db('son'), 'families', 'levi', 'items', 'חלב')));
    await assertSucceeds(deleteDoc(doc(db('dad'), 'families', 'levi', 'members', 'son')));
    await assertFails(getDoc(doc(db('son'), 'families', 'levi', 'items', 'חלב')));
  });
  it('a member cannot promote themselves', async () => {
    await createInvite('dad', 'levi', 'CODE16');
    await requestToJoin('son', 'levi', 'CODE16');
    await approve('dad', 'levi', 'son');
    await assertFails(updateDoc(doc(db('son'), 'families', 'levi', 'members', 'son'), { role: 'admin' }));
  });
  it('a member renames themselves; an admin renames anyone; nobody else', async () => {
    await createInvite('dad', 'levi', 'CODE17');
    await requestToJoin('son', 'levi', 'CODE17');
    await approve('dad', 'levi', 'son');
    const son = doc(db('son'), 'families', 'levi', 'members', 'son');
    await assertSucceeds(updateDoc(son, { displayName: 'רומי' }));
    await assertFails(updateDoc(son, { displayName: '' }));
    await assertFails(updateDoc(son, { displayName: 'x'.repeat(41) }));
    await assertFails(updateDoc(son, { displayName: 'רומי', role: 'admin' }));
    await assertFails(updateDoc(doc(db('son'), 'families', 'levi', 'members', 'dad'), { displayName: 'אבא' }));
    await assertSucceeds(updateDoc(doc(db('dad'), 'families', 'levi', 'members', 'son'), { displayName: 'רומי לוי' }));
    await assertFails(updateDoc(doc(db('stranger'), 'families', 'levi', 'members', 'son'), { displayName: 'זר' }));
  });
});

describe('tasks and events', () => {
  const task = (who: Who) => ({
    title: 'לתלות כביסה', assignee: 'daughter', due: '2026-10-12', done: false, deleted: false,
    createdBy: users[who].uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: users[who].uid,
  });
  const event = (who: Who) => ({
    title: 'חוג', date: '2026-10-12', time: '17:00', location: 'מתנ"ס', people: ['daughter'], deleted: false,
    createdBy: users[who].uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: users[who].uid,
  });
  it('members manage tasks and events; other families cannot see them', async () => {
    await assertSucceeds(setDoc(doc(db('dad'), 'families', 'levi', 'tasks', 't1'), task('dad')));
    await assertSucceeds(setDoc(doc(db('dad'), 'families', 'levi', 'events', 'e1'), event('dad')));
    await assertFails(getDoc(doc(db('neighbor'), 'families', 'levi', 'tasks', 't1')));
    await assertFails(getDoc(doc(db('neighbor'), 'families', 'levi', 'events', 'e1')));
    await assertFails(setDoc(doc(db('neighbor'), 'families', 'levi', 'tasks', 't2'), task('neighbor')));
  });
  it('rejects malformed tasks and events', async () => {
    await assertFails(setDoc(doc(db('dad'), 'families', 'levi', 'tasks', 't3'), { ...task('dad'), due: 'tomorrow' }));
    await assertFails(setDoc(doc(db('dad'), 'families', 'levi', 'events', 'e3'), { ...event('dad'), time: '5pm' }));
    const ev = event('dad') as { date: string };
    await assertSucceeds(setDoc(doc(db('dad'), 'families', 'levi', 'events', 'trip'), { ...ev, endDate: '2099-12-31' }));
    await assertFails(setDoc(doc(db('dad'), 'families', 'levi', 'events', 'e4'), { ...ev, endDate: ev.date }));
    await assertFails(setDoc(doc(db('dad'), 'families', 'levi', 'events', 'e5'), { ...ev, endDate: 'tomorrow' }));
    await assertSucceeds(setDoc(doc(db('dad'), 'families', 'levi', 'events', 'w1'), { ...ev, repeat: 'weekly', repeatUntil: '' }));
    await assertSucceeds(setDoc(doc(db('dad'), 'families', 'levi', 'events', 'w2'), { ...ev, repeat: 'weekly', repeatUntil: '2099-12-31' }));
    await assertFails(setDoc(doc(db('dad'), 'families', 'levi', 'events', 'w3'), { ...ev, repeat: 'daily' }));
    await assertFails(setDoc(doc(db('dad'), 'families', 'levi', 'events', 'w4'), { ...ev, repeat: 'weekly', repeatUntil: ev.date }));
    await assertSucceeds(setDoc(doc(db('dad'), 'families', 'levi', 'events', 'w5'), { ...ev, repeat: 'weekly', skipDates: ['2026-10-19'] }));
    await assertFails(setDoc(doc(db('dad'), 'families', 'levi', 'events', 'w6'), { ...ev, repeat: 'weekly', skipDates: '2026-10-19' }));
    await assertFails(setDoc(doc(db('dad'), 'families', 'levi', 'events', 'w7'), { ...ev, repeat: 'weekly', skipDates: Array(201).fill('2026-10-19') }));
    await assertFails(deleteDoc(doc(db('dad'), 'families', 'levi', 'tasks', 't1')));
  });
});

describe('shopping list and comments', () => {
  it('members cannot hard-delete items or write foreign fields', async () => {
    await assertFails(deleteDoc(doc(db('dad'), 'families', 'levi', 'items', 'חלב')));
    await assertFails(setDoc(doc(db('dad'), 'families', 'levi', 'items', 'x'), { ...item('dad', 'x'), evil: 1 }));
    await assertFails(setDoc(doc(db('dad'), 'families', 'levi', 'items', 'x'), { ...item('dad', 'x'), updatedBy: 'someone' }));
  });
  it('items record when they were bought', async () => {
    const ref = doc(db('dad'), 'families', 'levi', 'items', 'חלב');
    await assertSucceeds(updateDoc(ref, { checked: true, checkedAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: users.dad.uid }));
    await assertSucceeds(updateDoc(ref, { checkedAt: null, updatedAt: serverTimestamp(), updatedBy: users.dad.uid }));
    await assertFails(updateDoc(ref, { checkedAt: 'yesterday', updatedAt: serverTimestamp(), updatedBy: users.dad.uid }));
  });
  it('items can be kept on "our products" with a usual quantity', async () => {
    const ref = doc(db('dad'), 'families', 'levi', 'items', 'חלב');
    await assertSucceeds(updateDoc(ref, { staple: true, usualQty: '2', updatedAt: serverTimestamp(), updatedBy: users.dad.uid }));
    await assertFails(updateDoc(ref, { staple: 'yes', updatedAt: serverTimestamp(), updatedBy: users.dad.uid }));
    await assertFails(updateDoc(ref, { usualQty: 'x'.repeat(31), updatedAt: serverTimestamp(), updatedBy: users.dad.uid }));
    await assertFails(updateDoc(doc(db('neighbor'), 'families', 'levi', 'items', 'חלב'), { staple: true, updatedBy: users.neighbor.uid }));
  });
  it('a staple can have a quick-add button with a short name and a picture', async () => {
    const ref = doc(db('dad'), 'families', 'levi', 'items', 'חלב');
    await assertSucceeds(updateDoc(ref, { quick: true, quickLabel: 'חלב', quickEmoji: '🥛', updatedAt: serverTimestamp(), updatedBy: users.dad.uid }));
    await assertFails(updateDoc(ref, { quick: 'yes', updatedAt: serverTimestamp(), updatedBy: users.dad.uid }));
    await assertFails(updateDoc(ref, { quickLabel: 'x'.repeat(31), updatedAt: serverTimestamp(), updatedBy: users.dad.uid }));
    await assertFails(updateDoc(ref, { quickEmoji: 'x'.repeat(17), updatedAt: serverTimestamp(), updatedBy: users.dad.uid }));
  });
  it('comments: authors edit their own, others cannot', async () => {
    await createInvite('dad', 'levi', 'CODE17', 'child');
    await requestToJoin('daughter', 'levi', 'CODE17', 'child');
    await approve('dad', 'levi', 'daughter', 'child');
    const c = { targetType: 'item', targetId: 'חלב', text: 'לא צריך!', authorName: 'בת', createdAt: serverTimestamp() };
    await assertSucceeds(setDoc(doc(db('daughter'), 'families', 'levi', 'comments', 'c1'), { ...c, authorUid: 'daughter' }));
    await assertFails(setDoc(doc(db('daughter'), 'families', 'levi', 'comments', 'c2'), { ...c, authorUid: 'dad' }));
    await assertFails(updateDoc(doc(db('dad'), 'families', 'levi', 'comments', 'c1'), { text: 'כן צריך', editedAt: serverTimestamp() }));
    const mine = doc(db('daughter'), 'families', 'levi', 'comments', 'c1');
    await assertSucceeds(updateDoc(mine, { text: 'בעצם כן צריך', editedAt: serverTimestamp() }));
    await assertFails(updateDoc(mine, { text: '', editedAt: serverTimestamp() }));
    await assertFails(updateDoc(mine, { text: 'x', authorName: 'אבא', editedAt: serverTimestamp() }));
    await assertFails(getDoc(doc(db('neighbor'), 'families', 'levi', 'comments', 'c1')));
  });
  it('comments: may carry a small JPEG photo, nothing else', async () => {
    const c = { targetType: 'item', targetId: 'קמח', authorUid: 'dad', authorName: 'אבא', createdAt: serverTimestamp() };
    const ref = (id: string) => doc(db('dad'), 'families', 'levi', 'comments', id);
    await assertSucceeds(setDoc(ref('p1'), { ...c, text: '', image: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==' }));
    await assertSucceeds(setDoc(ref('p2'), { ...c, text: 'את זה', image: 'data:image/jpeg;base64,/9j/4AAQ' }));
    await assertFails(setDoc(ref('p3'), { ...c, text: '' }));
    await assertFails(setDoc(ref('p4'), { ...c, text: '', image: 'data:text/html;base64,PGgxPg==' }));
    await assertFails(setDoc(ref('p5'), { ...c, text: '', image: 'data:image/jpeg;base64,' + 'A'.repeat(700001) }));
  });
  it('a product has its own photo: a small JPEG the family adds, replaces and removes; outsiders cannot', async () => {
    await createInvite('dad', 'levi', 'CODE18', 'child');
    await requestToJoin('daughter', 'levi', 'CODE18', 'child');
    await approve('dad', 'levi', 'daughter', 'child');
    const p = { image: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==', by: 'dad', at: serverTimestamp() };
    const ref = (who: Who) => doc(db(who), 'families', 'levi', 'itemPhotos', 'i1');
    await assertSucceeds(setDoc(ref('dad'), p));
    await assertSucceeds(setDoc(ref('daughter'), { ...p, by: 'daughter' }));
    await assertSucceeds(getDoc(ref('dad')));
    await assertFails(setDoc(ref('dad'), { ...p, by: 'daughter' }));
    await assertFails(setDoc(ref('dad'), { ...p, image: 'data:text/html;base64,PGgxPg==' }));
    await assertFails(setDoc(ref('dad'), { ...p, image: 'data:image/jpeg;base64,' + 'A'.repeat(700001) }));
    await assertFails(setDoc(ref('dad'), { ...p, note: 'x' }));
    await assertFails(getDoc(ref('neighbor')));
    await assertFails(setDoc(ref('neighbor'), { ...p, by: 'neighbor' }));
    await assertFails(deleteDoc(ref('neighbor')));
    await assertSucceeds(deleteDoc(ref('daughter')));
  });
  it('comments may name up to 20 people to notify', async () => {
    const c = { targetType: 'item', targetId: 'קמח', text: 'סוגת', authorUid: 'dad', authorName: 'אבא', createdAt: serverTimestamp() };
    const ref = (id: string) => doc(db('dad'), 'families', 'levi', 'comments', id);
    await assertSucceeds(setDoc(ref('n1'), { ...c, notify: ['mom'] }));
    await assertFails(setDoc(ref('n2'), { ...c, notify: 'mom' }));
    await assertFails(setDoc(ref('n3'), { ...c, notify: Array(21).fill('x') }));
  });
  it('family chat messages are comments on the chat; outsiders cannot post or read', async () => {
    await createInvite('dad', 'levi', 'CODE18', 'child');
    await requestToJoin('daughter', 'levi', 'CODE18', 'child');
    await approve('dad', 'levi', 'daughter', 'child');
    const c = { targetType: 'chat', targetId: 'family', text: 'מי בבית?', authorUid: 'dad', authorName: 'אבא', createdAt: serverTimestamp() };
    await assertSucceeds(setDoc(doc(db('dad'), 'families', 'levi', 'comments', 'chat1'), { ...c, notify: ['mom'] }));
    await assertSucceeds(getDoc(doc(db('daughter'), 'families', 'levi', 'comments', 'chat1')));
    await assertFails(getDoc(doc(db('neighbor'), 'families', 'levi', 'comments', 'chat1')));
    await assertFails(setDoc(doc(db('neighbor'), 'families', 'levi', 'comments', 'chat2'), { ...c, authorUid: 'neighbor' }));
    await assertFails(setDoc(doc(db('dad'), 'families', 'levi', 'comments', 'chat3'), { ...c, targetType: 'secret' }));
  });
});

describe('weekly timetables', () => {
  const img = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
  it('a member uploads their own timetable; parents can upload for a child; the family can see it', async () => {
    await createInvite('dad', 'levi', 'CODE19', 'child');
    await requestToJoin('daughter', 'levi', 'CODE19', 'child');
    await approve('dad', 'levi', 'daughter', 'child');
    const s = (by: string) => ({ image: img, updatedAt: serverTimestamp(), updatedBy: by });
    await assertSucceeds(setDoc(doc(db('daughter'), 'families', 'levi', 'schedules', 'daughter'), s('daughter')));
    await assertSucceeds(setDoc(doc(db('dad'), 'families', 'levi', 'schedules', 'daughter'), s('dad')));
    await assertSucceeds(getDoc(doc(db('dad'), 'families', 'levi', 'schedules', 'daughter')));
    await assertFails(setDoc(doc(db('daughter'), 'families', 'levi', 'schedules', 'dad'), s('daughter')));
    await assertFails(setDoc(doc(db('daughter'), 'families', 'levi', 'schedules', 'daughter'), s('dad')));
    await assertFails(setDoc(doc(db('dad'), 'families', 'levi', 'schedules', 'stranger'), s('dad')));
    await assertFails(setDoc(doc(db('dad'), 'families', 'levi', 'schedules', 'dad'), { ...s('dad'), image: 'data:text/html;base64,PGgxPg==' }));
    await assertFails(getDoc(doc(db('neighbor'), 'families', 'levi', 'schedules', 'daughter')));
    await assertFails(deleteDoc(doc(db('daughter'), 'families', 'levi', 'schedules', 'dad')));
    await assertSucceeds(deleteDoc(doc(db('daughter'), 'families', 'levi', 'schedules', 'daughter')));
  });
});

describe('checklists', () => {
  it('members create lists and lines; outsiders cannot; lines need a real list', async () => {
    const L = { title: 'ציוד לטיול', emoji: '🏕️', createdBy: 'dad', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: 'dad' };
    const list = doc(db('dad'), 'families', 'levi', 'lists', 'trip');
    await assertSucceeds(setDoc(list, { ...L, categories: ['ביגוד', 'רחצה'] }));
    await assertFails(setDoc(doc(db('dad'), 'families', 'levi', 'lists', 'x'), { ...L, title: '' }));
    await assertFails(setDoc(doc(db('dad'), 'families', 'levi', 'lists', 'x'), { ...L, evil: 1 }));
    await assertFails(setDoc(doc(db('neighbor'), 'families', 'levi', 'lists', 'x'), { ...L, updatedBy: 'neighbor' }));
    const E = { listId: 'trip', text: 'פנס', done: false, order: 1, category: 'ביגוד', updatedAt: serverTimestamp(), updatedBy: 'dad' };
    const entry = doc(db('dad'), 'families', 'levi', 'listEntries', 'e1');
    await assertSucceeds(setDoc(entry, E));
    await assertSucceeds(updateDoc(entry, { done: true, updatedAt: serverTimestamp(), updatedBy: 'dad' }));
    await assertFails(setDoc(doc(db('dad'), 'families', 'levi', 'listEntries', 'e2'), { ...E, listId: 'nope' }));
    await assertFails(setDoc(doc(db('dad'), 'families', 'levi', 'listEntries', 'e2'), { ...E, text: '' }));
    await assertFails(getDoc(doc(db('neighbor'), 'families', 'levi', 'listEntries', 'e1')));
    await assertFails(deleteDoc(doc(db('neighbor'), 'families', 'levi', 'lists', 'trip')));
    await assertSucceeds(deleteDoc(entry));
    await assertSucceeds(deleteDoc(list));
  });
});

describe('drag order', () => {
  it('lists and private notes keep a whole-number place; nothing else', async () => {
    const d = db('dad');
    const list = doc(d, 'families', 'levi', 'lists', 'ranked');
    const base = { title: 'טיול', emoji: 'i:tent', createdBy: 'dad', updatedBy: 'dad' };
    await assertSucceeds(setDoc(list, { ...base, rank: 0 }));
    await assertSucceeds(updateDoc(list, { rank: 3, updatedBy: 'dad' }));
    await assertFails(updateDoc(list, { rank: -1, updatedBy: 'dad' }));
    await assertFails(updateDoc(list, { rank: 1.5, updatedBy: 'dad' }));
    await assertFails(updateDoc(list, { rank: 'first', updatedBy: 'dad' }));
    const priv = doc(d, 'families', 'levi', 'privateNotes', 'p-ranked');
    await assertSucceeds(setDoc(priv, { title: 'פרטי', emoji: 'i:note', kind: 'note', body: '', pinned: false, parentId: '', viewers: ['dad'], createdBy: 'dad', updatedBy: 'dad', rank: 2 }));
    await assertFails(updateDoc(priv, { rank: 'x', updatedBy: 'dad' }));
  });
});

describe('prices', () => {
  it('members record what they paid; only the payer or an admin removes it; outsiders cannot', async () => {
    await createInvite('dad', 'levi', 'CODE30', 'member');
    await requestToJoin('son', 'levi', 'CODE30', 'member');
    await approve('dad', 'levi', 'son', 'member');
    const P = { key: 'קוטג 3%', name: "קוטג' 3%", price: 5.9, store: 'רמי לוי', at: serverTimestamp(), by: 'son' };
    await assertSucceeds(setDoc(doc(db('son'), 'families', 'levi', 'prices', 'p1'), P));
    await assertSucceeds(setDoc(doc(db('son'), 'families', 'levi', 'prices', 'p2'), { ...P, price: 6, store: '' }));
    await assertSucceeds(getDocs(collection(db('dad'), 'families', 'levi', 'prices')));
    await assertFails(setDoc(doc(db('son'), 'families', 'levi', 'prices', 'x'), { ...P, by: 'dad' }));
    await assertFails(setDoc(doc(db('son'), 'families', 'levi', 'prices', 'x'), { ...P, price: -1 }));
    await assertFails(setDoc(doc(db('son'), 'families', 'levi', 'prices', 'x'), { ...P, price: '5' }));
    await assertFails(setDoc(doc(db('son'), 'families', 'levi', 'prices', 'x'), { ...P, store: 'א'.repeat(41) }));
    await assertFails(setDoc(doc(db('son'), 'families', 'levi', 'prices', 'x'), { ...P, note: 'x' }));
    await assertSucceeds(setDoc(doc(db('son'), 'families', 'levi', 'prices', 'p3'), { ...P, unit: 'kg' }));
    await assertFails(setDoc(doc(db('son'), 'families', 'levi', 'prices', 'x'), { ...P, unit: 'lb' }));
    await assertFails(updateDoc(doc(db('son'), 'families', 'levi', 'prices', 'p1'), { price: 1 }));
    await assertFails(getDocs(collection(db('neighbor'), 'families', 'levi', 'prices')));
    await assertFails(setDoc(doc(db('neighbor'), 'families', 'levi', 'prices', 'x'), { ...P, by: 'neighbor' }));
    await assertSucceeds(deleteDoc(doc(db('son'), 'families', 'levi', 'prices', 'p1')));
    await assertSucceeds(deleteDoc(doc(db('dad'), 'families', 'levi', 'prices', 'p2')));
  });
});

describe('notes', () => {
  it('members keep notes with text and attached JPEGs; outsiders cannot; files need a real note', async () => {
    await createInvite('dad', 'levi', 'CODE20', 'child');
    await requestToJoin('daughter', 'levi', 'CODE20', 'child');
    await approve('dad', 'levi', 'daughter', 'child');
    const N = { title: 'קודים לבית', emoji: '📝', kind: 'note', body: 'שער: 1234', createdBy: 'dad', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: 'dad' };
    const note = doc(db('dad'), 'families', 'levi', 'lists', 'n1');
    await assertSucceeds(setDoc(note, N));
    await assertSucceeds(updateDoc(doc(db('daughter'), 'families', 'levi', 'lists', 'n1'), { body: 'שער: 4321', pinned: true, updatedAt: serverTimestamp(), updatedBy: 'daughter' }));
    await assertFails(setDoc(doc(db('dad'), 'families', 'levi', 'lists', 'x'), { ...N, kind: 'other' }));
    await assertSucceeds(setDoc(doc(db('dad'), 'families', 'levi', 'lists', 'home'), { ...N, kind: 'folder', emoji: '📁', title: 'בית', parentId: '' }));
    await assertSucceeds(updateDoc(note, { parentId: 'home', updatedAt: serverTimestamp(), updatedBy: 'dad' }));
    await assertFails(updateDoc(note, { parentId: 'x'.repeat(65), updatedAt: serverTimestamp(), updatedBy: 'dad' }));
    await assertFails(setDoc(doc(db('dad'), 'families', 'levi', 'lists', 'x'), { ...N, body: 'א'.repeat(20001) }));
    await assertFails(setDoc(doc(db('dad'), 'families', 'levi', 'lists', 'x'), { ...N, pinned: 'yes' }));
    const F = { noteId: 'n1', image: 'data:image/jpeg;base64,/9j/4AAQ', name: 'חוזה.pdf', createdBy: 'daughter', createdAt: serverTimestamp() };
    const file = doc(db('daughter'), 'families', 'levi', 'noteFiles', 'f1');
    await assertSucceeds(setDoc(file, F));
    await assertSucceeds(getDoc(doc(db('dad'), 'families', 'levi', 'noteFiles', 'f1')));
    await assertFails(updateDoc(file, { name: 'אחר' }));
    await assertFails(setDoc(doc(db('daughter'), 'families', 'levi', 'noteFiles', 'f2'), { ...F, noteId: 'nope' }));
    await assertFails(setDoc(doc(db('daughter'), 'families', 'levi', 'noteFiles', 'f2'), { ...F, image: 'data:text/html;base64,PGgxPg==' }));
    await assertFails(setDoc(doc(db('neighbor'), 'families', 'levi', 'noteFiles', 'f2'), { ...F, createdBy: 'neighbor' }));
    await assertFails(getDoc(doc(db('neighbor'), 'families', 'levi', 'noteFiles', 'f1')));
    await assertFails(deleteDoc(doc(db('neighbor'), 'families', 'levi', 'noteFiles', 'f1')));
    await assertSucceeds(deleteDoc(doc(db('dad'), 'families', 'levi', 'noteFiles', 'f1')));
    await assertSucceeds(deleteDoc(note));
  });
});

describe('private notes', () => {
  it('only the chosen members read a private note and its files; only its creator changes who', async () => {
    await createInvite('dad', 'levi', 'CODE21', 'child');
    await requestToJoin('daughter', 'levi', 'CODE21', 'child');
    await approve('dad', 'levi', 'daughter', 'child');
    const P = { title: 'תעודות זהות', emoji: '📝', kind: 'note', body: '123456789', pinned: false, parentId: '', viewers: ['dad'], createdBy: 'dad', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: 'dad' };
    const ref = (who: Who) => doc(db(who), 'families', 'levi', 'privateNotes', 'p1');
    const file = (who: Who, id = 'f1') => doc(db(who), 'families', 'levi', 'privateNotes', 'p1', 'files', id);
    const F = { image: 'data:image/jpeg;base64,/9j/4AAQ', name: 'ת״ז.pdf', createdBy: 'dad', createdAt: serverTimestamp() };
    await assertSucceeds(setDoc(ref('dad'), P));
    await assertSucceeds(setDoc(file('dad'), F));
    await assertSucceeds(getDocs(query(collection(db('dad'), 'families', 'levi', 'privateNotes'), where('viewers', 'array-contains', 'dad'))));
    // The daughter (a family member, not a viewer) cannot read, query, edit or delete it.
    await assertFails(getDoc(ref('daughter')));
    await assertFails(getDocs(collection(db('daughter'), 'families', 'levi', 'privateNotes')));
    await assertSucceeds(getDocs(query(collection(db('daughter'), 'families', 'levi', 'privateNotes'), where('viewers', 'array-contains', 'daughter'))));
    await assertFails(getDoc(file('daughter')));
    await assertFails(getDocs(collection(db('daughter'), 'families', 'levi', 'privateNotes', 'p1', 'files')));
    await assertFails(updateDoc(ref('daughter'), { body: 'x', updatedAt: serverTimestamp(), updatedBy: 'daughter' }));
    await assertFails(deleteDoc(file('daughter')));
    await assertFails(deleteDoc(ref('daughter')));
    await assertFails(getDoc(ref('neighbor')));
    // Nobody can make a private note in someone else's name, or leave its creator out.
    await assertFails(setDoc(doc(db('daughter'), 'families', 'levi', 'privateNotes', 'p2'), { ...P, viewers: ['daughter'], updatedBy: 'daughter' }));
    await assertFails(setDoc(doc(db('dad'), 'families', 'levi', 'privateNotes', 'p2'), { ...P, viewers: ['daughter'] }));
    // Dad shares it with the daughter: now she reads and edits, but cannot change who sees it.
    await assertSucceeds(updateDoc(ref('dad'), { viewers: ['dad', 'daughter'], updatedAt: serverTimestamp(), updatedBy: 'dad' }));
    await assertSucceeds(getDoc(ref('daughter')));
    await assertSucceeds(getDocs(collection(db('daughter'), 'families', 'levi', 'privateNotes', 'p1', 'files')));
    await assertSucceeds(updateDoc(ref('daughter'), { body: '123456789\n987654321', updatedAt: serverTimestamp(), updatedBy: 'daughter' }));
    await assertFails(updateDoc(ref('daughter'), { viewers: ['daughter'], updatedAt: serverTimestamp(), updatedBy: 'daughter' }));
    await assertFails(updateDoc(ref('daughter'), { viewers: ['dad', 'daughter'], createdBy: 'daughter', updatedAt: serverTimestamp(), updatedBy: 'daughter' }));
    await assertSucceeds(setDoc(file('daughter', 'f2'), { ...F, createdBy: 'daughter' }));
    await assertFails(setDoc(file('daughter', 'f3'), { ...F, image: 'data:text/html;base64,PGgxPg==' }));
    await assertSucceeds(deleteDoc(file('dad', 'f2')));
    await assertSucceeds(deleteDoc(file('dad')));
    await assertSucceeds(deleteDoc(ref('dad')));
  });
});

describe('password-locked notes', () => {
  it('only the creator locks or unlocks; locked files are stored encrypted; lists cannot be locked', async () => {
    await createInvite('dad', 'levi', 'CODE22', 'child');
    await requestToJoin('daughter', 'levi', 'CODE22', 'child');
    await approve('dad', 'levi', 'daughter', 'child');
    const N = { title: 'קודים', emoji: '📝', kind: 'note', body: 'שער 1234', createdBy: 'dad', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: 'dad' };
    const note = (who: Who) => doc(db(who), 'families', 'levi', 'lists', 'n1');
    await assertSucceeds(setDoc(note('dad'), N));
    const lock = (by: string) => ({ locked: true, salt: 'c2FsdA==', body: 'aXY=.Y3Q=', updatedAt: serverTimestamp(), updatedBy: by });
    await assertFails(updateDoc(note('daughter'), lock('daughter')));
    await assertSucceeds(updateDoc(note('dad'), lock('dad')));
    // The daughter (who knows the password) edits the encrypted text, but cannot remove or change the lock.
    await assertSucceeds(updateDoc(note('daughter'), { body: 'aXYy.Y3Qy', updatedAt: serverTimestamp(), updatedBy: 'daughter' }));
    await assertFails(updateDoc(note('daughter'), { locked: false, salt: '', updatedAt: serverTimestamp(), updatedBy: 'daughter' }));
    await assertFails(updateDoc(note('daughter'), { salt: 'b3RoZXI=', updatedAt: serverTimestamp(), updatedBy: 'daughter' }));
    const F = { noteId: 'n1', secret: 'Y2lwaGVy', iv: 'aXZpdml2aXY=', name: 'ת״ז.pdf', createdBy: 'dad', createdAt: serverTimestamp() };
    await assertSucceeds(setDoc(doc(db('dad'), 'families', 'levi', 'noteFiles', 'f1'), F));
    await assertFails(setDoc(doc(db('dad'), 'families', 'levi', 'noteFiles', 'f2'), { ...F, secret: '<script>' }));
    await assertFails(setDoc(doc(db('dad'), 'families', 'levi', 'noteFiles', 'f2'), { ...F, image: 'data:image/jpeg;base64,/9j/' }));
    await assertSucceeds(updateDoc(note('dad'), { locked: false, salt: '', body: 'שער 1234', updatedAt: serverTimestamp(), updatedBy: 'dad' }));
    await assertFails(setDoc(doc(db('dad'), 'families', 'levi', 'lists', 'l1'), { title: 'טיול', emoji: '🏕️', locked: true, salt: 'c2FsdA==', createdBy: 'dad', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: 'dad' }));
    // A private note can be locked too, by its creator only.
    const P = { title: 'ת״ז', emoji: '📝', kind: 'note', body: 'x', pinned: false, parentId: '', viewers: ['dad', 'daughter'], createdBy: 'dad', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: 'dad' };
    const priv = (who: Who) => doc(db(who), 'families', 'levi', 'privateNotes', 'p1');
    await assertSucceeds(setDoc(priv('dad'), P));
    await assertFails(updateDoc(priv('daughter'), lock('daughter')));
    await assertSucceeds(updateDoc(priv('dad'), lock('dad')));
    await assertSucceeds(setDoc(doc(db('daughter'), 'families', 'levi', 'privateNotes', 'p1', 'files', 'f1'), { secret: 'Y2lwaGVy', iv: 'aXY=', name: 'a', createdBy: 'daughter', createdAt: serverTimestamp() }));
  });
});

describe('password-locked folders', () => {
  it('locking a folder may encrypt notes others wrote, only with that folder\'s salt; leaving the folder opens them', async () => {
    await createInvite('dad', 'levi', 'CODE23', 'child');
    await requestToJoin('daughter', 'levi', 'CODE23', 'child');
    await approve('dad', 'levi', 'daughter', 'child');
    const ref = (who: Who, id: string) => doc(db(who), 'families', 'levi', 'lists', id);
    const ts = (by: string) => ({ updatedAt: serverTimestamp(), updatedBy: by });
    await assertSucceeds(setDoc(ref('dad', 'f1'), { title: 'מסמכים', emoji: '📁', kind: 'folder', parentId: '', createdBy: 'dad', createdAt: serverTimestamp(), ...ts('dad') }));
    await assertSucceeds(setDoc(ref('daughter', 'n2'), { title: 'דרכון', emoji: '📝', kind: 'note', body: '123', parentId: 'f1', createdBy: 'daughter', createdAt: serverTimestamp(), ...ts('daughter') }));
    // Only the folder's creator locks the folder.
    await assertFails(updateDoc(ref('daughter', 'f1'), { locked: true, salt: 'U0FMVA==', body: 'aXY=.Y2hr', ...ts('daughter') }));
    await assertSucceeds(updateDoc(ref('dad', 'f1'), { locked: true, salt: 'U0FMVA==', body: 'aXY=.Y2hr', ...ts('dad') }));
    // Dad encrypts the daughter's note with the folder's salt, but not with a made-up one.
    await assertFails(updateDoc(ref('dad', 'n2'), { locked: true, salt: 'b3RoZXI=', lockFolder: 'f1', body: 'aXY=.Y3Q=', ...ts('dad') }));
    await assertSucceeds(updateDoc(ref('dad', 'n2'), { locked: true, salt: 'U0FMVA==', lockFolder: 'f1', body: 'aXY=.Y3Q=', ...ts('dad') }));
    // Moving it out of the folder opens it up again.
    await assertSucceeds(updateDoc(ref('daughter', 'n2'), { locked: false, salt: '', lockFolder: '', body: '123', parentId: '', ...ts('daughter') }));
    // A personal lock still belongs to the note's creator only.
    await assertSucceeds(updateDoc(ref('daughter', 'n2'), { locked: true, salt: 'bWluZQ==', lockFolder: '', body: 'aXY=.Y3Q=', ...ts('daughter') }));
    await assertFails(updateDoc(ref('dad', 'n2'), { locked: false, salt: '', body: 'x', ...ts('dad') }));
    await assertFails(updateDoc(doc(db('neighbor'), 'families', 'levi', 'lists', 'n2'), { locked: false, salt: '', body: 'x', ...ts('neighbor') }));
  });
});

describe('birthdays', () => {
  it('members keep birthdays with a valid date; outsiders cannot', async () => {
    const B = { name: 'סבתא רחל', day: 12, month: 3, year: 1950, group: 'family', updatedAt: serverTimestamp(), updatedBy: 'dad' };
    const ref = (id: string, who: Who = 'dad') => doc(db(who), 'families', 'levi', 'birthdays', id);
    await assertSucceeds(setDoc(ref('b1'), B));
    await assertSucceeds(setDoc(ref('b2'), { ...B, year: null, group: 'friends' }));
    await assertFails(setDoc(ref('x'), { ...B, month: 13 }));
    await assertFails(setDoc(ref('x'), { ...B, day: 0 }));
    await assertFails(setDoc(ref('x'), { ...B, group: 'enemies' }));
    await assertFails(setDoc(ref('x'), { ...B, name: '' }));
    await assertFails(setDoc(ref('x', 'neighbor'), { ...B, updatedBy: 'neighbor' }));
    await assertFails(getDoc(ref('b1', 'neighbor')));
    await assertSucceeds(deleteDoc(ref('b2')));
  });
});

describe('trips', () => {
  it('members plan trips with valid dates; other families cannot see or touch them', async () => {
    const T = { title: 'יוון', destination: 'אתונה', startDate: '2027-01-03', endDate: '2027-01-10', createdBy: 'dad', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: 'dad' };
    const ref = (id: string, who: Who = 'dad') => doc(db(who), 'families', 'levi', 'trips', id);
    await createInvite('dad', 'levi', 'CODE30', 'child');
    await requestToJoin('daughter', 'levi', 'CODE30', 'child');
    await approve('dad', 'levi', 'daughter', 'child');
    await assertSucceeds(setDoc(ref('t1'), T));
    await assertSucceeds(setDoc(ref('t2'), { ...T, endDate: T.startDate }));
    await assertFails(setDoc(ref('x'), { ...T, endDate: '2027-01-02' }));
    await assertFails(setDoc(ref('x'), { ...T, startDate: '3.1.2027' }));
    await assertFails(setDoc(ref('x'), { ...T, title: '' }));
    await assertFails(setDoc(ref('x'), { ...T, extra: 1 }));
    await assertFails(setDoc(ref('x', 'daughter'), { ...T, updatedBy: 'daughter' }));
    // Another member edits it, but cannot claim to have created it.
    await assertSucceeds(updateDoc(ref('t1', 'daughter'), { destination: 'כרתים', updatedAt: serverTimestamp(), updatedBy: 'daughter' }));
    await assertFails(updateDoc(ref('t1', 'daughter'), { createdBy: 'daughter', updatedAt: serverTimestamp(), updatedBy: 'daughter' }));
    // Family separation: the neighbor's family sees nothing and changes nothing.
    await assertFails(getDoc(ref('t1', 'neighbor')));
    await assertFails(getDocs(collection(db('neighbor'), 'families', 'levi', 'trips')));
    await assertFails(setDoc(ref('y', 'neighbor'), { ...T, createdBy: 'neighbor', updatedBy: 'neighbor' }));
    await assertFails(updateDoc(ref('t1', 'neighbor'), { title: 'x', updatedAt: serverTimestamp(), updatedBy: 'neighbor' }));
    await assertFails(deleteDoc(ref('t1', 'neighbor')));
    await assertFails(getDoc(doc(db('stranger'), 'families', 'levi', 'trips', 't1')));
    await assertSucceeds(deleteDoc(ref('t2', 'daughter')));
  });
});

describe('trip documents', () => {
  const files = (who: Who) => env.authenticatedContext(users[who].uid, { email: users[who].email }).storage() as unknown as FirebaseStorage;
  const pdf = new Uint8Array([37, 80, 68, 70, 45, 49]); // "%PDF-1"
  const TRIP = { title: 'יוון', destination: '', startDate: '2027-01-03', endDate: '2027-01-10', createdBy: 'dad', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: 'dad' };
  const path = 'families/levi/trips/t1/d1/tickets.pdf';
  const D = { tripId: 't1', category: 'flights', title: 'כרטיסים', fileName: 'tickets.pdf', path, contentType: 'application/pdf', size: 6, pages: 1, createdBy: 'dad', createdAt: serverTimestamp() };
  const JPEG = 'data:image/jpeg;base64,AAAA';

  beforeEach(async () => {
    await env.clearStorage();
    await setDoc(doc(db('dad'), 'families', 'levi', 'trips', 't1'), TRIP);
  });

  it('only the family stores, reads and removes the original files', async () => {
    await assertSucceeds(uploadBytes(ref(files('dad'), path), pdf, { contentType: 'application/pdf' }));
    await assertSucceeds(getBytes(ref(files('dad'), path)));
    // Another family, or someone signed in with no family, cannot read, add or remove.
    await assertFails(getBytes(ref(files('neighbor'), path)));
    await assertFails(getBytes(ref(files('stranger'), path)));
    await assertFails(uploadBytes(ref(files('neighbor'), 'families/levi/trips/t1/d2/x.pdf'), pdf, { contentType: 'application/pdf' }));
    await assertFails(deleteObject(ref(files('neighbor'), path)));
    // A file is never overwritten, and only document kinds are kept.
    await assertFails(uploadBytes(ref(files('dad'), path), pdf, { contentType: 'application/pdf' }));
    await assertFails(uploadBytes(ref(files('dad'), 'families/levi/trips/t1/d3/page.html'), pdf, { contentType: 'text/html' }));
    await assertSucceeds(uploadBytes(ref(files('dad'), 'families/levi/trips/t1/d4/plan.xlsx'), pdf, { contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    // Anything outside the trips folders is closed.
    await assertFails(uploadBytes(ref(files('dad'), 'elsewhere/x.pdf'), pdf, { contentType: 'application/pdf' }));
    await assertSucceeds(deleteObject(ref(files('dad'), path)));
  });

  it('document details and quick-look pages: family only, tied to their trip and file', async () => {
    const dref = (who: Who, id = 'd1') => doc(db(who), 'families', 'levi', 'tripDocs', id);
    const pref = (who: Who, id: string) => doc(db(who), 'families', 'levi', 'tripPages', id);
    await assertSucceeds(setDoc(dref('dad'), D));
    await assertFails(setDoc(dref('dad', 'd2'), { ...D, path: 'families/cohen/trips/t1/d2/x.pdf' }));
    await assertFails(setDoc(dref('dad', 'd2'), { ...D, path: path })); // the path must name the document itself
    await assertFails(setDoc(dref('dad', 'd2'), { ...D, tripId: 'no-such-trip', path: 'families/levi/trips/no-such-trip/d2/x.pdf' }));
    await assertFails(setDoc(dref('dad', 'd2'), { ...D, category: 'secrets', path: 'families/levi/trips/t1/d2/x.pdf' }));
    // Photos stay in Google Photos: no uploads in that category.
    await assertFails(setDoc(dref('dad', 'd2'), { ...D, category: 'photos', path: 'families/levi/trips/t1/d2/x.pdf' }));
    await assertFails(setDoc(dref('dad', 'd2'), { ...D, size: 30 * 1024 * 1024, path: 'families/levi/trips/t1/d2/x.pdf' }));
    await assertFails(setDoc(doc(db('neighbor'), 'families', 'levi', 'tripDocs', 'd5'), { ...D, createdBy: 'neighbor', path: 'families/levi/trips/t1/d5/x.pdf' }));
    await assertFails(getDoc(dref('neighbor')));
    // Renaming and moving to another category, nothing else.
    await assertSucceeds(updateDoc(dref('dad'), { title: 'טיסה הלוך', category: 'other' }));
    // A group inside the category: optional, a short name.
    await assertSucceeds(updateDoc(dref('dad'), { group: 'טיסות פנים' }));
    await assertFails(updateDoc(dref('dad'), { group: 'x'.repeat(41) }));
    await assertFails(updateDoc(dref('dad'), { group: 5 }));
    await assertSucceeds(setDoc(dref('dad', 'd6'), { ...D, group: 'הלוך וחזור', path: 'families/levi/trips/t1/d6/x.pdf' }));
    await assertFails(updateDoc(dref('dad'), { path: 'families/levi/trips/t1/d1/other.pdf' }));
    await assertFails(updateDoc(doc(db('neighbor'), 'families', 'levi', 'tripDocs', 'd1'), { title: 'x', category: 'other' }));
    // Pages: one per page the document says it has.
    await assertSucceeds(setDoc(pref('dad', 'd1_0'), { tripId: 't1', docId: 'd1', n: 0, image: JPEG }));
    await assertFails(setDoc(pref('dad', 'd1_1'), { tripId: 't1', docId: 'd1', n: 1, image: JPEG })); // more pages than the document has
    await assertFails(setDoc(pref('dad', 'x_0'), { tripId: 't1', docId: 'd1', n: 0, image: JPEG })); // must be named after its document
    await assertFails(setDoc(pref('dad', 'd1_0b'), { tripId: 't1', docId: 'd1', n: 0, image: 'data:text/html;base64,AAAA' }));
    await assertFails(getDoc(pref('neighbor', 'd1_0')));
    await assertFails(deleteDoc(pref('neighbor', 'd1_0')));
    await assertSucceeds(deleteDoc(pref('dad', 'd1_0')));
    await assertSucceeds(deleteDoc(dref('dad')));
  });
});

describe('trip links', () => {
  it('family members keep https links with a trip; other families cannot', async () => {
    await setDoc(doc(db('dad'), 'families', 'levi', 'trips', 't1'), { title: 'יוון', destination: '', startDate: '2027-01-03', endDate: '2027-01-10', createdBy: 'dad', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: 'dad' });
    const L = { tripId: 't1', category: 'itinerary', title: 'מסלול הטיול', url: 'https://docs.google.com/spreadsheets/d/abc/edit', createdBy: 'dad', createdAt: serverTimestamp() };
    const ref = (who: Who, id = 'l1') => doc(db(who), 'families', 'levi', 'tripLinks', id);
    await assertSucceeds(setDoc(ref('dad'), L));
    await assertFails(setDoc(ref('dad', 'l2'), { ...L, url: 'javascript:alert(1)' }));
    await assertFails(setDoc(ref('dad', 'l2'), { ...L, url: 'http://example.com' }));
    await assertFails(setDoc(ref('dad', 'l2'), { ...L, tripId: 'nope' }));
    await assertFails(setDoc(ref('dad', 'l2'), { ...L, createdBy: 'daughter' }));
    await assertSucceeds(updateDoc(ref('dad'), { title: 'מסלול', url: 'https://example.com/plan' }));
    await assertSucceeds(setDoc(ref('dad', 'l4'), { ...L, group: 'צפון' }));
    await assertSucceeds(setDoc(ref('dad', 'l6'), { ...L, category: 'photos', title: 'כל הטיול', url: 'https://photos.app.goo.gl/abc123' }));
    await assertFails(setDoc(ref('dad', 'l5'), { ...L, group: 'x'.repeat(41) }));
    await assertSucceeds(updateDoc(ref('dad'), { group: '' }));
    await assertFails(updateDoc(ref('dad'), { tripId: 'other' }));
    await assertFails(getDoc(ref('neighbor')));
    await assertFails(setDoc(ref('neighbor', 'l3'), { ...L, createdBy: 'neighbor' }));
    await assertFails(updateDoc(ref('neighbor'), { title: 'x' }));
    await assertFails(deleteDoc(ref('neighbor')));
    await assertSucceeds(deleteDoc(ref('dad')));
  });
});

describe('sending a trip category to family members', () => {
  it('a member asks for a notification about an existing trip; nobody reads it back; other families cannot', async () => {
    await setDoc(doc(db('dad'), 'families', 'levi', 'trips', 't1'), { title: 'יוון', destination: '', startDate: '2027-01-03', endDate: '2027-01-10', createdBy: 'dad', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: 'dad' });
    const S = { tripId: 't1', category: 'flights', to: ['daughter'], authorUid: 'dad', authorName: 'גיא', createdAt: serverTimestamp() };
    const ref = (who: Who, id = 's1') => doc(db(who), 'families', 'levi', 'sends', id);
    await assertSucceeds(setDoc(ref('dad'), S));
    await assertFails(getDoc(ref('dad')));
    await assertFails(updateDoc(ref('dad'), { to: ['mom'] }));
    await assertFails(deleteDoc(ref('dad')));
    await assertFails(setDoc(ref('dad', 's2'), { ...S, tripId: 'no-such-trip' }));
    await assertFails(setDoc(ref('dad', 's2'), { ...S, category: 'secrets' }));
    await assertFails(setDoc(ref('dad', 's2'), { ...S, to: [] }));
    await assertFails(setDoc(ref('dad', 's2'), { ...S, authorUid: 'daughter' }));
    await assertFails(setDoc(ref('dad', 's2'), { ...S, url: 'https://evil.example' }));
    await assertFails(setDoc(ref('neighbor', 's2'), { ...S, authorUid: 'neighbor' }));
  });
});

describe('suitcase lists', () => {
  it('a list may belong to an existing trip of the family, and stays with it', async () => {
    await setDoc(doc(db('dad'), 'families', 'levi', 'trips', 't1'), { title: 'יוון', destination: '', startDate: '2027-01-03', endDate: '2027-01-10', createdBy: 'dad', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: 'dad' });
    const L = { title: 'המזוודה של גיא', emoji: 'i:luggage', tripId: 't1', categories: ['מסמכים'], createdBy: 'dad', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: 'dad' };
    const ref = (who: Who, id = 'p1') => doc(db(who), 'families', 'levi', 'lists', id);
    await assertSucceeds(setDoc(ref('dad'), L));
    await assertFails(setDoc(ref('dad', 'p2'), { ...L, tripId: 'no-such-trip' }));
    await assertFails(updateDoc(ref('dad'), { tripId: 'other', updatedBy: 'dad', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(ref('dad'), { title: 'גיא', updatedBy: 'dad', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(ref('dad'), { color: '#d81b60', updatedBy: 'dad', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(ref('dad'), { color: 'red; x', updatedBy: 'dad', updatedAt: serverTimestamp() }));
    await assertSucceeds(setDoc(doc(db('dad'), 'families', 'levi', 'listEntries', 'e1'), { listId: 'p1', text: 'דרכון', done: false, order: 1, category: 'מסמכים', updatedAt: serverTimestamp(), updatedBy: 'dad' }));
    await assertFails(getDoc(ref('neighbor')));
  });
});

describe('notification devices', () => {
  it('only the owner registers or reads their phones', async () => {
    const d = { token: 'fcm-token', platform: 'ios', createdAt: serverTimestamp() };
    await assertSucceeds(setDoc(doc(db('dad'), 'users', 'dad', 'devices', 'p1'), d));
    await assertSucceeds(getDoc(doc(db('dad'), 'users', 'dad', 'devices', 'p1')));
    await assertFails(getDoc(doc(db('daughter'), 'users', 'dad', 'devices', 'p1')));
    await assertFails(setDoc(doc(db('daughter'), 'users', 'dad', 'devices', 'p2'), d));
    await assertFails(setDoc(doc(db('dad'), 'users', 'dad', 'devices', 'p3'), { ...d, platform: 'toaster' }));
  });
});
