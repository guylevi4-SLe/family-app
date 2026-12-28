'use strict';
const functions = require('firebase-functions/v1');
const admin = require('firebase-admin');
const { TARGET_COLLECTION, recipients, message, link, sendMessage, sendLink } = require('./notify');

admin.initializeApp();
const db = admin.firestore();

// When a comment names people to notify, push it to their phones.
exports.notifyOnComment = functions
  .region('europe-west1')
  .runWith({ memory: '256MB', timeoutSeconds: 30 })
  .firestore.document('families/{fid}/comments/{cid}')
  .onCreate(async (snap, ctx) => {
    const comment = snap.data();
    if (!Array.isArray(comment.notify) || comment.notify.length === 0) return;
    const { fid } = ctx.params;
    const family = db.collection('families').doc(fid);

    const members = await family.collection('members').get();
    const ids = members.docs.map((d) => d.id);
    if (!ids.includes(comment.authorUid)) return; // rules already enforce this
    const to = recipients(comment, ids);
    if (to.length === 0) return;

    let targetTitle = '';
    const col = TARGET_COLLECTION[comment.targetType];
    if (col) {
      const target = await family.collection(col).doc(String(comment.targetId)).get();
      targetTitle = target.get('name') || target.get('title') || '';
    }
    const { title, body } = message(comment, targetTitle);

    await push(to, { title, body, url: link(comment), tag: `${comment.targetType}:${comment.targetId}` });
  });

// "שליחה לבן משפחה": a trip category sent to family members, pushed to their phones.
// The request is deleted once handled; it is only a doorbell.
exports.notifyOnSend = functions
  .region('europe-west1')
  .runWith({ memory: '256MB', timeoutSeconds: 30 })
  .firestore.document('families/{fid}/sends/{sid}')
  .onCreate(async (snap, ctx) => {
    const send = snap.data();
    try {
      const family = db.collection('families').doc(ctx.params.fid);
      const ids = (await family.collection('members').get()).docs.map((d) => d.id);
      if (!ids.includes(send.authorUid)) return; // rules already enforce this
      const to = recipients({ notify: send.to, authorUid: send.authorUid }, ids);
      const trip = await family.collection('trips').doc(String(send.tripId)).get();
      if (to.length === 0 || !trip.exists) return;
      const { title, body } = sendMessage(send, trip.get('title') || '');
      await push(to, { title, body, url: sendLink(send), tag: `send:${send.tripId}:${send.category}` });
    } finally {
      await snap.ref.delete();
    }
  });

/** Pushes a data-only message to every phone of these people, and forgets dead phones. */
async function push(uids, data) {
  const devices = (await Promise.all(uids.map((uid) => db.collection('users').doc(uid).collection('devices').get())))
    .flatMap((q) => q.docs);
  const tokens = devices.map((d) => d.get('token')).filter(Boolean);
  if (tokens.length === 0) return;

  // Data-only message: the app's service worker shows it (required on iPhone).
  const res = await admin.messaging().sendEachForMulticast({
    tokens,
    data,
    webpush: { headers: { Urgency: 'high', TTL: '86400' } },
  });

  // Forget phones that uninstalled the app or turned notifications off.
  const dead = res.responses
    .map((r, i) => (!r.success && /registration-token-not-registered|invalid-registration-token|invalid-argument/.test(r.error?.code || '') ? devices[i].ref : null))
    .filter(Boolean);
  await Promise.all(dead.map((ref) => ref.delete()));
}
