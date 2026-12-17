// dock-unified-harness 에서 실제 포인터/클릭으로 툴팁 수명을 검증한다.
export async function checkTooltips({ ev, check, move, click, sleep, key, shot }) {
  await checkGlide({ ev, check, move, click, sleep, shot });
  check(await ev(`(() => {
    const fixture=document.createElement('div');fixture.id='tooltip-probe';
    fixture.style.cssText='position:fixed;right:8px;top:120px;z-index:125;padding:20px';
    fixture.title='부모 설명';
    const button=document.createElement('button');button.id='tooltip-probe-button';
    button.title='클릭 전 설명';button.setAttribute('aria-label','툴팁 검증');
    button.innerHTML='<span>검증 버튼</span>';
    button.onclick=()=>{button.title='클릭 후 설명';fixture.title='변경된 부모 설명';};
    fixture.append(button);document.body.append(fixture);return true;
  })()`) === true,'tooltip fixture mounted');
  const hovered = () => ev(`(() => {
    const button=document.querySelector('#tooltip-probe-button'),parent=button.parentElement;
    return !button.hasAttribute('title') && !parent.hasAttribute('title');
  })()`);
  const text = () => ev(`document.querySelector('.tip.on')?.textContent ?? null`);
  // 말풍선이 뜨는 것은 시계(500ms) 뒤다 — 고정 650ms 만 기다리면 바쁜 판에서 한 번씩 놓쳤다(2026-10-27). 뜰 것을 기대하는 자리는 2초까지 본다.
  const shownText = async (want) => { const end=Date.now()+2000; let v=await text(); while (v !== want && Date.now()<end) { await sleep(50); v=await text(); } return v; };
  try {
    await move(50,100);
    const r=await ev(`(() => {const r=document.querySelector('#tooltip-probe-button').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    await move(r.x,r.y); await sleep(650);
    check(await shownText('클릭 전 설명') === '클릭 전 설명','hover shows themed tooltip');
    check(await hovered() === true,'hover suppresses native titles including ancestors');
    await click('#tooltip-probe-button'); await sleep(650);
    check(await text() === null,'click dismisses themed tooltip while pointer stays');
    check(await hovered() === true,'click and title update cannot restore native tooltip under stationary pointer');
    await move(r.x+1,r.y); await sleep(650);
    check(await hovered() === true,'movement within clicked button still suppresses native tooltip');
    check(await ev(`document.querySelector('#tooltip-probe-button').getAttribute('aria-label')`) === '툴팁 검증','click preserves accessible label');
    await move(50,100);
    check(await ev(`document.querySelector('#tooltip-probe-button').title==='클릭 후 설명' && document.querySelector('#tooltip-probe').title==='변경된 부모 설명'`) === true,
      'leaving restores latest child and ancestor titles');
    await move(r.x,r.y); await sleep(650);
    check(await shownText('클릭 후 설명') === '클릭 후 설명','reentering shows updated themed tooltip');
    const longUrl = `https://example.com/${'x'.repeat(400)}`;
    await ev(`document.querySelector('#tooltip-probe-button').title=${JSON.stringify(longUrl)}`);
    check(await shownText(longUrl) === longUrl && await ev(`(() => {
      const tip = document.querySelector('.tip.on');
      const { left, right, width } = tip.getBoundingClientRect();
      return left >= 8 && right <= innerWidth - 8 && width === Math.min(360, innerWidth - 16)
        && tip.scrollWidth <= tip.clientWidth;
    })()`) === true, 'a long URL wraps and repositions an open tooltip at the right edge');
    await ev(`document.querySelector('#tooltip-probe-button').title='상태 변경 설명'`); await sleep(50);
    check(await shownText('상태 변경 설명') === '상태 변경 설명' && await hovered() === true,'reactive title update refreshes themed tooltip without native fallback');
    await key('ShiftLeft','Shift',8); await sleep(650);
    check(await hovered() === true && await text() === null,'keydown dismisses bubble without exposing native tooltip');
    await move(50,100);
    check(await ev(`document.querySelector('#tooltip-probe-button').title`) === '상태 변경 설명','leaving after dismissal restores latest title');

    await key('Tab');
    await ev(`document.querySelector('#tooltip-probe-button').focus()`); await sleep(650);
    // 2026-10-08 수정(`tooltip.svelte.ts` 머리말) — WebView2 는 Tab 포커스에도 네이티브 말풍선을 띄워 둘이 겹쳤다: 키보드 포커스
    // 동안에도 `title` 을 옮기고, 이름은 aria 로 지킨다(이미 `aria-label` 이 있으면 같은 글을 `aria-description` 으로 잠시 얹는다).
    check(await shownText('상태 변경 설명') === '상태 변경 설명' && await ev(`(() => { const b=document.querySelector('#tooltip-probe-button'); return !b.hasAttribute('title') && b.getAttribute('aria-label') === '툴팁 검증' && b.getAttribute('aria-description') === '상태 변경 설명'; })()`) === true,
      'keyboard focus shows themed tooltip · native title moved off while focused · name kept in aria');
    await move(r.x,r.y); await sleep(650);
    check(await hovered() === true && await text() === '상태 변경 설명','pointer entering keyboard-focused target suppresses native titles too');

    await move(50,100); await ev(`document.querySelector('#tooltip-probe-button').blur();document.querySelector('#tooltip-probe').setAttribute('data-native-tooltip','')`);
    await move(r.x,r.y); await sleep(650);
    check(await text() === null && await ev(`document.querySelector('#tooltip-probe-button').title`) === '상태 변경 설명','explicit native-tooltip exception remains untouched');
  } finally {
    await move(50,100);
    await ev(`document.querySelector('#tooltip-probe').remove()`);
  }
}

// 색 반전 · 같은 줄의 옆 단추로 따라 이동 · 위아래 줄은 새로 뜸 · 나가면 걷힘
async function checkGlide({ ev, check, move, sleep, shot }) {
  await ev(`(() => {
    const f=document.createElement('div');f.id='tip-glide';
    f.style.cssText='position:fixed;left:400px;top:200px;z-index:125;display:grid;grid-template-columns:40px 40px;gap:8px';
    f.innerHTML=['짧게','오른쪽으로 나란히 분할 (Ctrl+Shift+D)','아랫줄'].map((t,i)=>'<button data-g="'+i+'" style="height:40px;padding:0" title="'+t+'">'+i+'</button>').join('');
    document.body.append(f);
  })()`);
  const over = async (i, dx = 0) => { const r=JSON.parse(await ev(`(() => {const r=document.querySelector('[data-g="${i}"]').getBoundingClientRect();return JSON.stringify({x:r.x+r.width/2,y:r.y+r.height/2});})()`)); await move(r.x+dx,r.y); };
  const tips = async () => JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('.tip')].map((t)=>({on:t.classList.contains('on'),text:t.textContent,mark:t.dataset.mark??null})))`));
  const until = async (fn, ms = 2000) => { const end=Date.now()+ms; let v=await fn(); while (!v && Date.now()<end) { await sleep(20); v=await fn(); } return v; };
  const theme = await ev(`document.documentElement.getAttribute('data-theme')`);
  try {
    await move(50,100); await over(0);
    check(await until(async () => (await tips())[0]?.on === true) === true, 'glide: first tooltip shows');
    await sleep(250);
    // 표식을 심는다 — 옮긴 뒤에도 있으면 새로 뜬 것이 아니라 같은 말풍선이다
    await ev(`(() => { const t=document.querySelector('.tip.on'); t.dataset.mark='same'; window.__glide=[];
      const tick=()=>{ if(!window.__glide) return; const b=document.querySelector('.tip'); if(b){const r=b.getBoundingClientRect(); window.__glide.push([Math.round(r.left),Math.round(r.width),Math.round(r.height)]);} requestAnimationFrame(tick); }; tick(); })()`);
    const started = Date.now();
    await over(1);
    const moved = await until(async () => { const t=await tips(); return t.length===1 && t[0].text.startsWith('오른쪽') && t[0]; }, 400);
    check(moved && moved.mark === 'same', `glide: neighbour keeps the same bubble without the 500ms wait (${Date.now()-started}ms)`);
    await sleep(350);
    const frames = JSON.parse(await ev(`(() => { const f=window.__glide; window.__glide=null; return JSON.stringify(f); })()`));
    const widths = [...new Set(frames.map((f)=>f[1]))];
    check(widths.length > 3 && new Set(frames.map((f)=>f[2])).size === 1, `glide: width moves through in-between sizes on one line (${widths.slice(0,8)})`);
    const centered = await ev(`(() => { const t=document.querySelector('.tip').getBoundingClientRect(),b=document.querySelector('[data-g="1"]').getBoundingClientRect(); return Math.abs((t.left+t.right)-(b.left+b.right))/2; })()`);
    check(centered < 1, `glide: ends centred under the neighbour (${centered})`);
    for (const t of ['dark','light']) {
      await ev(t === 'light' ? `document.documentElement.setAttribute('data-theme','light')` : `document.documentElement.removeAttribute('data-theme')`);
      await sleep(60);
      const c = JSON.parse(await ev(`(() => { const lum=(v)=>{const c=document.createElement('canvas').getContext('2d');c.fillStyle=v;c.fillRect(0,0,1,1);const [r,g,b]=c.getImageData(0,0,1,1).data;return (r*.299+g*.587+b*.114)/255;};
        const s=getComputedStyle(document.querySelector('.tip')),k=getComputedStyle(document.querySelector('.tip .keycap'));
        return JSON.stringify({bg:lum(s.backgroundColor),fg:lum(s.color),key:lum(k.color)}); })()`));
      check(t === 'dark' ? c.bg > .9 && c.fg < .2 && c.key < .2 : c.bg < .3 && c.fg > .85 && c.key > .85, `tooltip is inverted in ${t} (${JSON.stringify(c)})`);
      if (shot) await shot(`tooltip-${t}.png`);
    }
    await over(0);
    await until(async () => (await tips())[0]?.text === '짧게', 400);
    await over(2); await sleep(250);
    check((await tips()).length === 0, 'glide: a row below does not inherit the bubble');
    check(await until(async () => { const t=await tips(); return t[0]?.on && t[0].text === '아랫줄' && t[0].mark === null; }) === true, 'glide: the row below shows its own after the delay');
    await move(50,100); await sleep(60);
    check((await tips()).length === 1, 'leaving keeps the bubble briefly');
    await sleep(500);
    check((await tips()).length === 0, 'leaving removes the bubble');
  } finally {
    await ev(theme ? `document.documentElement.setAttribute('data-theme','${theme}')` : `document.documentElement.removeAttribute('data-theme')`);
    await ev(`(() => { window.__glide=null; document.querySelector('#tip-glide').remove(); })()`);
  }
}
