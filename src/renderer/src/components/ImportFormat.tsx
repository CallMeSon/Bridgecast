import type { PptImportFormat } from '../../../shared/settings'
import { Choice } from './ui-v2/bridgecast/settings-controls'

const OPTIONS: readonly { value: PptImportFormat; label: string }[] = [
  { value: 'odp', label: 'LibreOffice (.odp)' },
  { value: 'original', label: 'As imported' }
]

/**
 * Linux only. What the working copy of an imported PowerPoint file is: converted to a LibreOffice
 * presentation, or the PowerPoint file as it was. The imported file itself is never changed.
 */
export function ImportFormat({
  value,
  onChange
}: {
  value: PptImportFormat
  onChange(v: PptImportFormat): void
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-2" data-testid="import-format">
      <span className="text-sm font-medium text-secondary" id="import-format-label">
        Save imported PowerPoint files as
      </span>
      <Choice<PptImportFormat>
        label="Save imported PowerPoint files as"
        value={value}
        options={OPTIONS}
        testId="import-format-seg"
        onChange={onChange}
        className="w-full"
      />
      <p className="m-0 text-sm text-tertiary">
        The file you import is never changed. This applies to the next import.
      </p>
    </div>
  )
}
