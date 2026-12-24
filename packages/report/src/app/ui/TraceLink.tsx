import { Icon } from "./icons.js";

/** A link to one trace in the tracing backend the config names (`tracing.link`). */
export function TraceLink({ href, title }: { href: string; title?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" title={title}>
      Open trace <Icon name="external" size={12} />
    </a>
  );
}
