import { describe, expect, it } from 'vitest'
import { onlyDecoration } from './handoff'

// A frame captured from an idle Claude Code session with its snow falling.
const snow = "\u001b[2;38H\u001b[38;2;92;96;104m\u2808\u001b[104G\u2802\u001b[m\u001b[K\u001b[4;27H\u001b[38;2;163;169;179m\u2840\u001b[33G \u001b[64G \u001b[71G \u001b[119G\u001b[38;2;92;96;104m\u2810\u001b[6;29H \u001b[54G \u001b[96G     \u001b[38;2;163;169;179m\u2880 \u001b[111G\u001b[38;2;92;96;104m\u2802\u001b[7;95H\u001b[38;2;163;169;179m\u2808\u001b[8;118H\u001b[m\u001b[K\u001b[9;45H\u001b[38;2;92;96;104m\u2801\u001b[119G\u2801\u001b[11;25H \u001b[41G\u2840\u001b[51G\u001b[38;2;139;145;155m*\u001b[76G\u001b[38;2;92;96;104m\u2801\u001b[86G \u001b[117G  \u2840\u001b[13;46H\u001b[m\u001b[K\u001b[19;11H\u001b[38;2;163;169;179m\u2840\u001b[39G\u001b[38;2;139;145;155m*\u001b[20;79H\u001b[m\u001b[K\u001b[25;68H\u001b[38;2;139;145;155m*\u001b[m\u001b[30;3H\u001b[?25h"

describe('telling work apart from decoration', () => {
  it('ignores redraws that only paint flakes and move the cursor', () => {
    expect(onlyDecoration(snow)).toBe(true)
    expect(onlyDecoration('\x1b[?25h\x1b[30;3H ✻ * ·\r\n\x1b]0;title\x07')).toBe(true)
  })

  it('counts anything with words or numbers', () => {
    expect(onlyDecoration('\x1b[38;2;215;119;87m✶ \x1b[3GG')).toBe(false)
    expect(onlyDecoration('\x1b[5;1H(12s · ↓ 18 tokens)')).toBe(false)
    expect(onlyDecoration('❯ 1. Yes')).toBe(false)
  })
})
