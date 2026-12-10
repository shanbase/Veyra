import test from 'node:test';
import assert from 'node:assert/strict';

process.env.REDIS_URL = '';
const { messageNotificationPreview } = await import('./notifications.mjs');

test('text content passes through trimmed', () => {
  assert.equal(messageNotificationPreview({ content: '  hello there  ', image_url: null }), 'hello there');
});

test('poll markers read as a poll, not raw markup', () => {
  assert.equal(messageNotificationPreview({ content: '[[poll:abc-123]]', image_url: null }), 'Sent a poll');
});

test('single media kinds get their own sentence', () => {
  assert.equal(messageNotificationPreview({ content: '', image_url: 'https://cdn.example/x.png' }), 'Sent an image');
  assert.equal(messageNotificationPreview({ content: '', image_url: ['https://cdn.example/x.gif'] }), 'Sent an image');
  assert.equal(messageNotificationPreview({ content: '', image_url: ['video:https://cdn.example/x.mp4'] }), 'Sent a video');
  assert.equal(messageNotificationPreview({ content: '', image_url: ['audio:https://cdn.example/x.webm:1200'] }), 'Sent a voice message');
  assert.equal(messageNotificationPreview({ content: '', image_url: ['music:eyJ1cmwiOiJ4In0'] }), 'Sent a music file');
  assert.equal(messageNotificationPreview({ content: '', image_url: ['file:eyJ1cmwiOiJ4In0'] }), 'Sent a file');
  assert.equal(messageNotificationPreview({ content: '', image_url: ['sticker:eyJ1cmwiOiJ4In0'] }), 'Sent a sticker');
});

test('multiple attachments collapse by kind', () => {
  const imgs = JSON.stringify(['https://a/1.png', 'https://a/2.gif', 'https://a/3.png']);
  assert.equal(messageNotificationPreview({ content: '', image_url: imgs }), 'Sent 3 images');
  const mixed = ['video:https://a/1.mp4', 'audio:https://a/2.webm:900'];
  assert.equal(messageNotificationPreview({ content: '', image_url: mixed }), 'Sent 2 attachments');
  const voices = ['audio:https://a/1.webm:100', 'audio:https://a/2.webm:200'];
  assert.equal(messageNotificationPreview({ content: '', image_url: voices }), 'Sent 2 voice messages');
});

test('empty rows keep the (no text) fallback', () => {
  assert.equal(messageNotificationPreview({ content: '', image_url: null }), '(no text)');
  assert.equal(messageNotificationPreview({}), '(no text)');
  assert.equal(messageNotificationPreview({ content: '   ', image_url: '[]' }), '(no text)');
});
