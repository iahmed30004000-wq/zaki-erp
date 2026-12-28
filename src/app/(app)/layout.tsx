import { BackLink, DeskBar, PhoneBars, SideMenu } from '@/components/shell/ShellNav';
import { requireUser } from '@/core/auth/guard';
import { db } from '@/core/db';
import { applyLayout, bottomBar } from '@/core/layout/arrangement';
import { NAV_GROUPS, visibleNav } from '@/core/layout/registry';
import { effectiveLayout } from '@/core/layout/store';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const layout = await effectiveLayout(db, user, 'SIDEBAR');
  const items = applyLayout(visibleNav(user.permissions), layout);
  const bottom = bottomBar(items, layout);
  const who = { name: user.name, role: user.roleName };
  const strip = ({ id, href, label, short, icon, group }: (typeof items)[number]) => ({ id, href, label, short, icon, group });
  return (
    <div className="shell">
      <SideMenu items={items.map(strip)} groups={NAV_GROUPS} who={who} />
      <div className="min0">
        <PhoneBars bottom={bottom.map(strip)} all={items.map(strip)} groups={NAV_GROUPS} pinned={layout.pinned} who={who} />
        {/* every line the person may open, even one hidden from their menu, can be jumped to */}
        <DeskBar all={visibleNav(user.permissions).map(strip)} groups={NAV_GROUPS} who={who} />
        <main className="content">
          {/* Before arranging: a line the person hid is still the parent of its inner pages. */}
          <BackLink all={visibleNav(user.permissions).map(strip)} />
          {children}
        </main>
      </div>
    </div>
  );
}
