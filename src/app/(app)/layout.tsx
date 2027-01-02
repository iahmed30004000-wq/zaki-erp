import { cookies } from 'next/headers';
import { BackLink, DeskBar, PhoneBars, SideMenu } from '@/components/shell/ShellNav';
import { requireUser } from '@/core/auth/guard';
import { db } from '@/core/db';
import { waitingFor } from '@/core/home/summary';
import { applyLayout, bottomBar } from '@/core/layout/arrangement';
import { SIDE_COOKIE, waitingBadges } from '@/core/layout/more';
import { NAV_GROUPS, visibleNav } from '@/core/layout/registry';
import { effectiveLayout } from '@/core/layout/store';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const [layout, waiting, jar] = await Promise.all([effectiveLayout(db, user, 'SIDEBAR'), waitingFor(db, user), cookies()]);
  const items = applyLayout(visibleNav(user.permissions), layout);
  const bottom = bottomBar(items, layout);
  const who = { name: user.name, role: user.roleName };
  // what waits for this person's decision, as a number beside its line and on the bell (only the kinds they may decide)
  const badges = waitingBadges(waiting);
  const strip = ({ id, href, label, short, icon, group }: (typeof items)[number]) => ({ id, href, label, short, icon, group });
  return (
    <div className="shell">
      <SideMenu items={items.map(strip)} groups={NAV_GROUPS} badges={badges} who={who} startMini={jar.get(SIDE_COOKIE)?.value === 'mini'} />
      <div className="min0">
        <PhoneBars bottom={bottom.map(strip)} all={items.map(strip)} groups={NAV_GROUPS} pinned={layout.pinned} who={who} waiting={waiting} />
        {/* every line the person may open, even one hidden from their menu, can be jumped to */}
        <DeskBar all={visibleNav(user.permissions).map(strip)} groups={NAV_GROUPS} waiting={waiting} />
        <main className="content">
          {/* Before arranging: a line the person hid is still the parent of its inner pages. */}
          <BackLink all={visibleNav(user.permissions).map(strip)} />
          {children}
        </main>
      </div>
    </div>
  );
}
