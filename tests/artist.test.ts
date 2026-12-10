import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { splitArtistNames, tokenizeArtists } from '../src/shell/artist.ts';

describe('artist splitting', () => {
  it('splits concatenated artist names by separators while preserving order', () => {
    assert.deepEqual(
      splitArtistNames('塞壬唱片-MSR/F.L.O.A.T (白羽) / 张晶'),
      ['塞壬唱片-MSR', 'F.L.O.A.T (白羽)', '张晶'],
    );
    const tokens = tokenizeArtists('A / B、C');
    assert.deepEqual(tokens, [
      { text: 'A', name: 'A' },
      { text: ' / ', name: undefined },
      { text: 'B', name: 'B' },
      { text: '、', name: undefined },
      { text: 'C', name: 'C' },
    ]);
  });

  it('prefers structured contributors so slash-containing artist names stay intact', () => {
    const contributors = [
      { role: 'artist', name: 'AC/DC', entity_id: 'ar-1' },
      { role: 'lyricist', name: 'Someone Else', entity_id: 'ly-1' },
      { role: 'uploader', name: 'Live Channel', entity_id: 'up-2' },
    ];
    assert.deepEqual(splitArtistNames('AC/DC / Live Channel', contributors), ['AC/DC', 'Live Channel']);
    assert.deepEqual(tokenizeArtists('AC/DC / Live Channel', contributors), [
      { text: 'AC/DC', name: 'AC/DC', entityId: 'ar-1' },
      { text: ' / ' },
      { text: 'Live Channel', name: 'Live Channel', entityId: 'up-2' },
    ]);
  });
});
