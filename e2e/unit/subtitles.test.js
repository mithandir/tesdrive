import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseVtt, pickDefaultSubtitle, activeCueText } from '../../public/js/player/subtitles.js';

test('parseVtt: header, ids, mm:ss and hh:mm:ss timestamps, multi-line text', () => {
  const vtt = `WEBVTT

00:00.500 --> 00:03.000
Hello subtitle

second
00:03.500 --> 00:06.000 align:start position:10%
Line one
Line two

01:00:06.500 --> 01:00:11.000
Third line
`;
  assert.deepEqual(parseVtt(vtt), [
    { start: 0.5, end: 3, text: 'Hello subtitle' },
    { start: 3.5, end: 6, text: 'Line one\nLine two' },
    { start: 3606.5, end: 3611, text: 'Third line' },
  ]);
});

test('parseVtt: CRLF, BOM, NOTE/STYLE/REGION blocks, tags and entities', () => {
  const vtt = '\uFEFFWEBVTT - title\r\nKind: captions\r\n\r\nNOTE a comment\r\n00:01.000 --> 00:02.000\r\n\r\nSTYLE\r\n::cue { color: red }\r\n\r\nREGION\r\nid:x\r\n\r\n00:01.000 --> 00:02.000\r\n<i>Hi</i> <c.yellow>there</c> &amp; <00:01.500>you &lt;3\r\n';
  assert.deepEqual(parseVtt(vtt), [{ start: 1, end: 2, text: 'Hi there & you <3' }]);
});

test('parseVtt: ignores garbage and empty cues', () => {
  assert.deepEqual(parseVtt(''), []);
  assert.deepEqual(parseVtt('WEBVTT\n\n00:01.000 --> 00:02.000\n\n\nnot a cue\n\n00:xx --> 00:02\nbad'), []);
});

test('pickDefaultSubtitle: language, then forced, else null', () => {
  const tracks = [
    { index: 3, label: 'English', language: 'eng', url: '/e' },
    { index: 4, label: 'Deutsch', language: 'ger', url: '/g' },
    { index: 5, label: 'Forced', language: 'fra', forced: true, url: '/f' },
  ];
  assert.equal(pickDefaultSubtitle(tracks, 'ger').index, 4);
  assert.equal(pickDefaultSubtitle(tracks, 'GER').index, 4);
  assert.equal(pickDefaultSubtitle(tracks, 'spa').index, 5);
  assert.equal(pickDefaultSubtitle(tracks, null).index, 5);
  assert.equal(pickDefaultSubtitle(tracks.slice(0, 2), 'spa'), null);
  assert.equal(pickDefaultSubtitle(tracks.slice(0, 2), null), null);
  assert.equal(pickDefaultSubtitle([], 'eng'), null);
  assert.equal(pickDefaultSubtitle(undefined, 'eng'), null);
});

test('activeCueText picks every cue covering t', () => {
  const cues = [{ start: 1, end: 3, text: 'a' }, { start: 2, end: 4, text: 'b' }, { start: 5, end: 6, text: 'c' }];
  assert.equal(activeCueText(cues, 0.5), '');
  assert.equal(activeCueText(cues, 1), 'a');
  assert.equal(activeCueText(cues, 2.5), 'a\nb');
  assert.equal(activeCueText(cues, 3), 'b'); // end is exclusive
  assert.equal(activeCueText(cues, 4.5), '');
  assert.equal(activeCueText(cues, 5.5), 'c');
});
