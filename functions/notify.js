'use strict';
// Pure helpers for comment notifications (no Firebase imports, so they are unit-testable).

const TARGET_COLLECTION = { item: 'items', task: 'tasks', event: 'events' };

/** Who should get a push: listed, family members, not the author, at most 20. */
function recipients(comment, memberIds) {
  const wanted = Array.isArray(comment.notify) ? comment.notify : [];
  const members = new Set(memberIds);
  return [...new Set(wanted)].filter((uid) => uid !== comment.authorUid && members.has(uid)).slice(0, 20);
}

/** The text shown on the lock screen. */
function message(comment, targetTitle) {
  const who = comment.authorName || 'מישהו מהמשפחה';
  const about = comment.targetType === 'chat' ? ' · צ׳אט משפחתי' : targetTitle ? ` · ${targetTitle}` : '';
  const text = (comment.text || '').trim();
  const body = text ? (text.length > 140 ? `${text.slice(0, 139)}…` : text) : '📷 תמונה';
  return { title: `${who}${about}`, body };
}

/** Where tapping the notification lands. */
function link(comment) {
  if (comment.targetType === 'chat') return '/?open=chat';
  const q = new URLSearchParams({ open: 'comments', type: comment.targetType, id: comment.targetId });
  return `/?${q}`;
}

// A trip category sent to a family member ("שליחה לבן משפחה"): what it's called with "the".
const TRIP_CATEGORY_THE = {
  flights: 'הטיסות',
  stay: 'הלינה',
  transport: 'הרכב והתחבורה',
  attractions: 'האטרקציות והכרטיסים',
  insurance: 'הביטוח',
  itinerary: 'המסלול',
  photos: 'התמונות',
  other: 'המסמכים',
};

/** The lock-screen text for a sent trip category, in the sender's words (so no he/she wording). */
function sendMessage(send, tripTitle) {
  const who = send.authorName || 'מישהו מהמשפחה';
  const what = TRIP_CATEGORY_THE[send.category] || 'המסמכים';
  return { title: tripTitle ? `${who} · ${tripTitle}` : who, body: `שלחתי לך את ${what} של הטיול` };
}

/** Where tapping it lands: the trip, open on that category. */
function sendLink(send) {
  return `/?${new URLSearchParams({ open: 'trip', trip: send.tripId, cat: send.category })}`;
}

module.exports = { TARGET_COLLECTION, TRIP_CATEGORY_THE, recipients, message, link, sendMessage, sendLink };
