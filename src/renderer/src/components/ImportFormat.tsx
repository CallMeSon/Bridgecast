import type { PptImportFormat } from '../../../shared/settings'
import type { SettingsRowData } from './settings-parts'
import { Choice } from './ui-v2/bridgecast/settings-controls'

const OPTIONS: readonly { value: PptImportFormat; label: string }[] = [
  { value: 'odp', label: 'LibreOffice (.odp)' },
  { value: 'original', label: 'As imported' }
]

/**
 * Linux only. What the working copy of an imported PowerPoint file is: converted to a LibreOffice
 * presentation, or the PowerPoint file as it was. The imported file itself is never changed.
 */
export function importFormatRow({
  value,
  onChange
}: {
  value: PptImportFormat
  onChange(v: PptImportFormat): void
}): SettingsRowData {
  return {
    id: 'import-format',
    title: 'Save imported PowerPoint files as',
    description: 'The file you import is never changed. This applies to the next import.',
    control: (
      <Choice<PptImportFormat>
        label="Save imported PowerPoint files as"
        value={value}
        options={OPTIONS}
        testId="import-format-seg"
        onChange={onChange}
        className="w-80"
      />
    )
  }
}
