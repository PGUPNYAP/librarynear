"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { BarChart3, Building2, CalendarCheck, ClipboardCheck, Loader2, MapPinned, Search, UserRoundCog, Users, Zap } from "lucide-react";

const ITEMS = [
  { href: "/admin", label: "Leads Inbox", icon: Users },
  { href: "/admin/libraries", label: "Libraries Editor", icon: Building2 },
  { href: "/sales/quick-fill", label: "Quick fill", icon: Zap },
  { href: "/admin/owner-submissions", label: "Owner Submissions", icon: ClipboardCheck },
  { href: "/admin/focusx", label: "FocusX booking", icon: CalendarCheck },
  { href: "/admin/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/admin/assignments", label: "Assignments", icon: MapPinned },
  { href: "/admin/search", label: "Search learning", icon: Search },
  { href: "/admin/team", label: "Team", icon: UserRoundCog },
];

/** Shows a spinner the moment a link is clicked, so a slow page never looks like a dead click. */
function PendingIcon({ icon: Icon }: { icon: typeof Users }) {
  const { pending } = useLinkStatus();
  return pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Icon className="h-4 w-4" aria-hidden />;
}

export function AdminNav() {
  const pathname = usePathname();
  return (
    <nav className="flex flex-1 flex-col gap-1 px-4 py-6">
      {ITEMS.map((item) => {
        const active = item.href === "/admin" ? pathname === "/admin" : pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${active ? "bg-primary/10 text-primary" : "text-black hover:bg-muted"}`}
          >
            <PendingIcon icon={item.icon} />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
