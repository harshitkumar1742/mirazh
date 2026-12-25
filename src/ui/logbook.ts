/**
 * Log Book (J, or from the pause notice): the stats page, kept like a port keeps a discharge
 * book. Left page: jobs cleared, sea marks (one box each), money earned. Right page: each job
 * with its stamp, and the best runs: longest slide, close passes, longest jump, top speed, and
 * the best time or count for each event. Numbers and short labels only.
 * Read from record.ts (kept across sessions) with the sim's live figures where it has them.
 */
import { state } from '../core/state';
import { h, esc, grouped } from './paper';
import { log, fmtTime } from './record';

const dash = '<span class="nil">—</span>';

export class Logbook {
  el: HTMLElement;
  private open = false;

  constructor(parent: HTMLElement) {
    this.el = h('div', 'logbook');
    parent.appendChild(this.el);
  }

  isOpen() { return this.open; }

  toggle(v = !this.open) {
    this.open = v;
    this.el.classList.toggle('on', v);
    if (!v) return;
    this.render();
    const book = this.el.querySelector('.lb-book') as HTMLElement;
    book.classList.remove('placed'); void book.offsetWidth; book.classList.add('placed');
  }

  private render() {
    const found = Math.max(log.seaMarks.length, state.seaMarks?.found ?? 0);
    const total = state.seaMarks?.total ?? log.seaTotal;
    const jobs = log.jobOrder.map((id) => ({ id, ...log.jobs[id] })).filter((j) => j.title);
    const cleared = jobs.length;
    // best per event: the sim's live table first, then what the book already holds
    const posts = state.activityPosts ?? [];
    const events = new Map<string, { title: string; kind: string; best: number | null }>();
    for (const p of posts) events.set(p.id, { title: p.title, kind: p.kind, best: null });
    for (const [id, r] of Object.entries(log.records)) events.set(id, { title: r.title, kind: r.kind, best: r.best });
    for (const [id, v] of Object.entries(state.records ?? {})) {
      const e = events.get(id) ?? { title: id, kind: 'trial', best: null };
      if (e.best == null || (e.kind === 'trial' ? v < e.best : v > e.best)) e.best = v;
      events.set(id, e);
    }
    const runs: [string, string, string][] = [
      ['Longest slide', log.bestDrift ? grouped(log.bestDrift) : '', 'pts'],
      ['Close passes', log.bestChain ? `×${log.bestChain}` : '', ''],
      ['Longest jump', log.bestJump ? String(log.bestJump) : '', 'm'],
      ['Top speed', log.topKmh ? String(log.topKmh) : '', 'km/h'],
      ['Distance', log.km >= 0.05 ? log.km.toFixed(1) : '', 'km'],
      ...[...events.values()].map((e): [string, string, string] => [e.title, e.best == null ? '' : e.kind === 'trial' ? fmtTime(e.best) : String(e.best), '']),
    ];
    this.el.innerHTML = `
      <div class="lb-book">
        <section class="lb-page lb-left">
          <h1>Log Book</h1>
          <dl class="lb-big">
            <div><dt>Jobs cleared</dt><dd>${cleared}</dd></div>
            <div><dt>Sea marks</dt><dd>${found}<small>/${total}</small></dd></div>
            <div><dt>Earned</dt><dd>${grouped(log.earned)}</dd></div>
          </dl>
          <div class="lb-marks"><span class="boxes">${Array.from({ length: total }, (_, i) => `<i class="${i < found ? 'x' : ''}"></i>`).join('')}</span></div>
          <footer class="lb-foot"><span><kbd>ESC</kbd>CLOSE</span></footer>
        </section>
        <section class="lb-page lb-right">
          <div class="lb-h">JOBS</div>
          <table class="lb-jobs">
            <tbody>${jobs.map((j, i) => `<tr><td class="t">${esc(j.title)}</td><td class="mono">+${grouped(j.reward)}</td><td class="st"><b style="rotate:${((i * 37) % 9) - 4}deg">CLEARED</b></td></tr>`).join('')}
              ${Array.from({ length: Math.max(0, 4 - jobs.length) }, () => '<tr class="rule"><td class="t"></td><td></td><td class="st"></td></tr>').join('')}</tbody>
          </table>
          <div class="lb-h">BEST RUNS</div>
          <table class="lb-runs">
            <tbody>${runs.map(([k, v, u]) => `<tr><th>${esc(k)}</th><td class="v">${v || dash}</td><td class="u">${v ? esc(u) : ''}</td></tr>`).join('')}</tbody>
          </table>
        </section>
      </div>`;
  }
}
