"use client";

import { useRef } from "react";

/**
 * Filter bar that applies as soon as a dropdown changes. Picking a new city
 * clears the locality, since localities belong to one city.
 */
export function AutoSubmitFilterForm({ children, className }: { children: React.ReactNode; className?: string }) {
  const formRef = useRef<HTMLFormElement>(null);
  return (
    <form
      ref={formRef}
      className={className}
      onChange={(event) => {
        const target = event.target as HTMLElement;
        if (target.tagName !== "SELECT") return;
        const form = formRef.current;
        if (!form) return;
        if ((target as HTMLSelectElement).name === "city") {
          const locality = form.elements.namedItem("locality") as HTMLSelectElement | null;
          if (locality) locality.value = "";
        }
        form.requestSubmit();
      }}
    >
      {children}
    </form>
  );
}
