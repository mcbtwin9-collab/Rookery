// Rookery 0.4 decision rules. Evidence is measured in search and tactics.
const tiers = ['best','excellent','good','inaccuracy','mistake','blunder'];
const S = cp => 100 / (1 + Math.exp(-0.00368208 * cp));

function cpGrade(top, move) {
  if (![top, move].every(Number.isInteger) || move > top) return null;
  const lost = S(top) - S(move);
  if (top - move <= 10 && lost <= 1) return 'best';
  if (lost <= 2) return 'excellent';
  if (lost <= 5) return 'good';
  if (lost <= 10) return 'inaccuracy';
  return lost <= 20 ? 'mistake' : 'blunder';
}

// Both records use the mover's perspective. No sentinel centipawns.
// result is a verified W/D/L, mate is a signed integer, cp is a finite integer.
function grade(top, move) {
  const value = {W:1, D:0, L:-1};
  const a = value[top.result], b = value[move.result];
  const solved = Number.isInteger(a) && Number.isInteger(b);
  if (solved && b !== a) return b < a ? 'blunder' : null;
  if (top.mate === 0 || move.mate === 0) return null;
  if (top.mate > 0 && move.mate > 0) {
    if (move.mate < top.mate) return null;
    return move.mate === top.mate ? 'best' : 'excellent';
  }
  if (top.mate < 0 && move.mate < 0) {
    if (move.mate < top.mate) return null;
    return move.mate === top.mate ? 'best' : 'good';
  }
  if (move.mate > 0 || top.mate < 0) return null;
  if (top.mate > 0) {
    if (move.mate < 0 || b === 0 || b === -1) return 'blunder';
    if (b === 1 || move.cp >= 300) return 'inaccuracy';
    if (!Number.isInteger(move.cp)) return null;
    return move.cp <= 50 ? 'blunder' : 'mistake';
  }
  if (move.mate < 0) {
    if (a === 1 || a === 0) return 'blunder';
    if (a === -1 || top.cp <= -300) return 'inaccuracy';
    return Number.isInteger(top.cp) ? 'blunder' : null;
  }
  if (Number.isInteger(top.cp) && Number.isInteger(move.cp) && move.cp > top.cp) return null;
  const g = cpGrade(top.cp, move.cp);
  if (!solved) return g;
  if (g === null) return move.topPick === false ? 'good' : 'best';
  return tiers.indexOf(g) > 2 ? 'good' : g;
}

function narrow(t) {
  if (!t || !t.complete || !t.difficult || !t.tempting || !t.caused) return false;
  if (!Number.isInteger(t.legal) || !Number.isInteger(t.safe) ||
      t.legal < 2 || t.safe < 1 || t.safe > 3 || t.safe >= t.legal) return false;
  if (!Number.isFinite(t.drop) || t.drop <= 5 || t.drop > 100) return false;
  const few = 4 * t.safe <= t.legal;
  const sharp = t.legal < 4 && t.safe === 1 && t.hiddenDefense &&
                (t.drop >= 20 || t.nextBrilliant);
  return Boolean((few || sharp) &&
    (t.nextBrilliant || (t.drop >= 10 && Number.isFinite(t.attackerScore) &&
                        t.attackerScore >= 60 && t.attackerScore <= 100)));
}

// The caller supplies only evidence that passed the verification rules.
// "samples" holds up to three comparable grades, oldest first.
function decide({legal, terminal = false, samples = [], proof = false, e = {}, book = false, played = false}) {
  const empty = (state, tag = null) => ({
    state, grade:null, title:tag, stamp:tag, arrow:null, review:null,
    tags:state !== 'terminal' && legal > 0 && book ? ['book'] : []
  });
  if (terminal || legal === 0) return empty('terminal');
  if (legal === 1) return empty('forced','forced');
  const grades = Array.from(samples.slice(-3)), g = grades.at(-1);
  if (!Number.isInteger(legal) || legal < 2 || !tiers.includes(g)) return empty('pending');
  const stable = test => (proof ? test(g) : grades.length === 3 &&
    grades.every(x => tiers.includes(x) && test(x)));
  const i = x => tiers.indexOf(x);
  const sound = stable(x => i(x) <= 2);
  const best = stable(x => x === 'best');
  const error = stable(x => i(x) >= 3);
  const show = sound && e.supported === true;
  const eligible = show && !e.hopeless;
  const exactGrade = stable(x => x === g);
  const gift = stable(x => x === 'blunder') && ['q','r'].includes(e.piece) &&
    e.direct && e.avoidable && e.captureSound && e.captureDecisive && e.netLoss >= 1;
  const investment = eligible && e.voluntary && e.topCapture && e.netLoss >= 1 && e.compensation;
  const brilliant = eligible && best && e.paradox && e.payoff && e.difficult &&
    e.routine === false && (e.basedOnOffer === false || (e.basedOnOffer && investment));
  const great = eligible && best && !brilliant && e.unique && e.difficult &&
    e.routine === false && (e.gap >= 10 || e.resultGap || (e.gap > 5 && e.critical === true));
  const tricky = eligible && stable(x => x === 'excellent' || x === 'good') && narrow(e.trap);
  const prevention = eligible && (e.stopsPlan || e.rescue);
  const zug = eligible && e.zugProof;
  const waiting = eligible && stable(x => i(x) <= 1) && e.hold && !brilliant &&
    !great && !investment && !tricky && !prevention && !zug;
  const title = brilliant ? 'brilliant' : great ? 'great' : g;
  const tags = [gift && 'gift', tricky && 'tricky', investment && !brilliant && 'sacrifice',
    zug && 'zugzwang', prevention && 'prevention', book && 'book', waiting && 'waiting'].filter(Boolean);
  const stamp = gift ? 'gift' : i(g) >= 3 ? g : brilliant ? 'brilliant' :
    tricky ? 'tricky' : investment ? 'sacrifice' : great ? 'great' : tags[0] || g;
  const arrow = !show ? null : brilliant ? 'brilliant' : tricky ? 'tricky' :
    investment ? 'sacrifice' : 'best';
  const review = !played || !error ? null :
    e.lostWin ? 'missedWin' : e.lostSave ? 'missedSave' :
    e.lostMate ? 'missedMate' : e.lostTactic ? 'missedTactic' : null;
  return {state:exactGrade ? 'confirmed' : 'provisional',grade:g,title,tags,stamp,arrow,review};
}
export {tiers,S,cpGrade,grade,narrow,decide};
