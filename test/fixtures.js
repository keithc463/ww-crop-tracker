// A made-up marketplace page in the layout the game's Ctrl+A, Ctrl+C gives (names invented).
// Copied at 14:03:42 server time (UTC), with the mouse on the crop (its tooltip at the end).

const L = '‭';
const P = '‬';
/** A number as the game writes it: between direction marks. */
const n = (v) => `${L}${v}${P}`;

/** The page's lines from the top bar to the deliveries list and the sidebar. */
export function marketplacePage({ tooltip = true, glued = false } = {}) {
  const row = (wood, clay, iron, crop) =>
    glued ? `${n(wood)}${n(clay)}${n(iron)}${n(crop)}` : [n(wood), n(clay), n(iron), n(crop)].join('\n');
  return [
    '12',
    n('5,425'),
    n('8,400'),
    n('205,700'),
    '4,582',
    '950',
    '14,219',
    n('480,000'),
    '211,707',
    '6,540',
    'Switch to avatar for sitting',
    'Server time: 14:03:42 (UTC)',
    'Marketplace Level 20',
    'Send resources',
    'Incoming deliveries',
    '7',
    'Resources',
    'Arrival',
    'Transport from 04 North : Alice',
    `${n(`${n('1')}×`)}`,
    row(0, 0, 0, '54,984'),
    'In 00:00:33 at 14:04',
    'Transport from 00 Capital : Bob',
    `${n(`${n('2')}×`)}`,
    row(0, 0, 0, '104,326'),
    'In 00:01:39 at 14:05',
    row(0, 0, 0, '104,326'),
    'In 01:07:41 at 15:11',
    'Transport from 00 Lava : Carol',
    `${n(`${n('3')}×`)}`,
    // Delivered already (no "In" line).
    row(0, 0, 0, '51,750'),
    row(0, 0, 0, '51,750'),
    'In 00:21:05 at 14:24',
    row(0, 0, 0, '51,750'),
    'In 01:12:37 at 15:16',
    'Return to Dragon : Dave',
    `${n(`${n('2')}×`)}`,
    // The merchants' trip home, then their next delivery.
    row(0, 0, 0, '72,000'),
    'In 00:10:00 at 14:13',
    row(0, 0, 0, '72,000'),
    'In 00:59:36 at 15:03',
    'Expected total',
    '=',
    '0',
    '0',
    '0',
    '439,136',
    'Outgoing deliveries',
    '0',
    'No outgoing deliveries',
    'Erin',
    'WW Alpha',
    `Population: ${n('1020')}`,
    'Villages 17/19',
    'WW Alpha',
    `${L}(${L}35${P}|${L}−${L}91${P}${P})${P}`,
    '01 Home',
    `${L}(${L}32${P}|${L}−${L}114${P}${P})${P}`,
    '© 2004 - 2026 Travian Games GmbH',
    ...(tooltip ? ['Crop', 'Production less building upkeep: -108378', 'Empty in: 1:57:12', 'Click for more information'] : []),
  ].join('\r\n');
}

/** 14:03:42 UTC on some day: the page's server time. */
export const COPIED = 1_795_000_000 - (1_795_000_000 % 86_400) + 14 * 3600 + 3 * 60 + 42;
