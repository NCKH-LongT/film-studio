type Props = { href: string; label: string; filename?: string };

export function TemplateDownloadIcon({ href, label, filename }: Props) {
  return <a className="template-download-icon" href={href} download={filename || true} title={label} aria-label={label}>
    <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3v12m-4-4 4 4 4-4M4 17v3h16v-3" />
    </svg>
  </a>;
}
