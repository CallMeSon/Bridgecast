import type { ReactElement, ReactNode } from 'react'

export function GallerySectionCard({
  id,
  title,
  subtitle,
  children
}: {
  id: string
  title: string
  subtitle: string
  children: ReactNode
}): ReactElement {
  return (
    <section
      data-gallery-section={id}
      className="flex flex-col gap-5 rounded-xl bg-primary_alt p-6 shadow-xs ring-1 ring-secondary_alt ring-inset"
    >
      <div className="flex flex-col gap-0.5">
        <h2 className="m-0 text-lg font-semibold text-primary">{title}</h2>
        <p className="m-0 text-sm text-tertiary">{subtitle}</p>
      </div>
      {children}
    </section>
  )
}

export function GallerySpecimen({
  label,
  children
}: {
  label: string
  children: ReactNode
}): ReactElement {
  return (
    <div className="flex flex-col items-start gap-2">
      {children}
      <span className="text-xs font-medium text-tertiary">{label}</span>
    </div>
  )
}
