import { describe, expect, it } from 'vitest'
import { INWARD_TEMPLATE_HEADERS, parseInwardExcelRows } from './inward-excel-parser'

const CATALOG = [
  { name: 'Solar PV Module', unit: 'Nos' },
  { name: 'Inverter', unit: 'Nos' },
  { name: 'Structure', unit: 'Nos' },
  { name: 'PVC PIPE', unit: 'Nos' },
  { name: '4.0 SQMM DC CABLE RED & BLACK', unit: 'Mtr' },
]

describe('inward-excel-parser', () => {
  it('merges multi-row and comma-separated serials for panels, inverter, and structure, and ignores serials for others', () => {
    const grid = [
      INWARD_TEMPLATE_HEADERS,
      ['Solar PV Module', '', 'Nos', 'PNL-1, PNL-2'],
      ['solar pv module', 1, '', 'PNL-2; PNL-3'],
      ['Inverter', 1, 'Nos', 'INV-10'],
      ['Structure', 2, 'Nos', 'STR-1\nSTR-2'],
      ['PVC PIPE', 50, 'Nos', 'IGNORED-SN'],
      ['PVC PIPE', 25, '', ''],
      ['4.0 SQMM DC CABLE RED & BLACK', 120, 'Mtr', ''],
      // Untouched pre-filled template rows should be skipped silently without warnings
      ['Solar PV Module', '', 'Nos', ''],
      ['PVC PIPE', '', 'Nos', ''],
    ]

    const result = parseInwardExcelRows(grid, CATALOG)
    expect(result.errors).toEqual([])
    expect(result.items).toEqual([
      {
        materialName: 'Solar PV Module',
        unit: 'Nos',
        qty: 3,
        serialNos: ['PNL-1', 'PNL-2', 'PNL-3'],
        requiresSerial: true,
      },
      {
        materialName: 'Inverter',
        unit: 'Nos',
        qty: 1,
        serialNos: ['INV-10'],
        requiresSerial: true,
      },
      {
        materialName: 'Structure',
        unit: 'Nos',
        qty: 2,
        serialNos: ['STR-1', 'STR-2'],
        requiresSerial: true,
      },
      {
        materialName: 'PVC PIPE',
        unit: 'Nos',
        qty: 75,
        serialNos: [],
        requiresSerial: false,
      },
      {
        materialName: '4.0 SQMM DC CABLE RED & BLACK',
        unit: 'Mtr',
        qty: 120,
        serialNos: [],
        requiresSerial: false,
      },
    ])
    expect(result.warnings.some((w) => w.includes('duplicate serial "PNL-2"'))).toBe(true)
    expect(result.warnings.some((w) => w.includes('Ignored serial numbers for "PVC PIPE"'))).toBe(true)
  })

  it('reports unknown material names and missing Material header', () => {
    const missing = parseInwardExcelRows([['Foo', 'Bar']], CATALOG)
    expect(missing.errors[0]).toContain('Missing "Material" column')

    const unknown = parseInwardExcelRows(
      [
        INWARD_TEMPLATE_HEADERS,
        ['Mystery Box', 5, 'Nos', ''],
        ['Inverter', 1, 'Nos', 'INV-99'],
      ],
      CATALOG,
    )
    expect(unknown.errors).toHaveLength(1)
    expect(unknown.errors[0]).toContain('Mystery Box')
    expect(unknown.items).toHaveLength(1)
    expect(unknown.items[0].serialNos).toEqual(['INV-99'])
  })
})
