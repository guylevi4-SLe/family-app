import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const { recipients, message, link, sendMessage, sendLink } = createRequire(import.meta.url)('../functions/notify.js');

describe('comment notifications', () => {
  const comment = { authorUid: 'dad', authorName: 'גיא', text: 'את הקמח של סוגת', targetType: 'item', targetId: 'קמח' };

  it('notifies only listed family members, never the author or outsiders', () => {
    expect(recipients({ ...comment, notify: ['ravit', 'dad', 'stranger', 'ravit'] }, ['dad', 'ravit', 'kid'])).toEqual(['ravit']);
    expect(recipients(comment, ['dad', 'ravit'])).toEqual([]);
  });

  it('builds the lock-screen text', () => {
    expect(message(comment, 'קמח')).toEqual({ title: 'גיא · קמח', body: 'את הקמח של סוגת' });
    expect(message({ ...comment, text: '' }, 'קמח').body).toBe('📷 תמונה');
    expect(message({ ...comment, text: 'א'.repeat(300) }, '').body.length).toBe(140);
  });

  it('family chat messages say so and open the chat', () => {
    const chat = { ...comment, targetType: 'chat', targetId: 'family' };
    expect(message(chat, '').title).toBe('גיא · צ׳אט משפחתי');
    expect(link(chat)).toBe('/?open=chat');
  });

  it('links to the comment thread', () => {
    expect(link(comment)).toBe('/?open=comments&type=item&id=%D7%A7%D7%9E%D7%97');
  });

  it('a sent trip category speaks in the sender\'s words and opens the trip on it', () => {
    const send = { tripId: 't1', category: 'flights', authorName: 'גיא', to: ['ravit'] };
    expect(sendMessage(send, 'יוון')).toEqual({ title: 'גיא · יוון', body: 'שלחתי לך את הטיסות של הטיול' });
    expect(sendMessage({ ...send, category: 'stay' }, '').title).toBe('גיא');
    expect(sendMessage({ ...send, category: 'weird' }, 'יוון').body).toBe('שלחתי לך את המסמכים של הטיול');
    expect(sendLink(send)).toBe('/?open=trip&trip=t1&cat=flights');
  });
});
