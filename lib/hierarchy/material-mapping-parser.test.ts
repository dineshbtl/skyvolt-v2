import { describe, expect, it } from 'vitest'
import {
  MAPPING_TEMPLATE_HEADERS,
  parseMaterialMappingRows,
} from './material-mapping-parser'

describe('material-mapping-parser', () => {
  it('parses panel serials, inverter serial, structure serial, and non-serial quantities cleanly', () => {
    const grid = [
      MAPPING_TEMPLATE_HEADERS,
      [
        'SRV-001',
        '353310007456',
        'Gopal Yadav',
        'Banavasi',
        'PNL-1',
        'PNL-2',
        'PNL-3',
        'PNL-4',
        'INV-101',
        'STR-201',
        '1', // Bolts Set Qty
        '',
        '10', // DC Cable Black (Mtr)
      ],
      // Untouched pre-filled location row should be skipped cleanly
      ['SRV-002', '353310007967', 'Naresh Verma', 'Banavasi', '', '', '', '', '', '', '', '', ''],
    ]

    const { rows } = parseMaterialMappingRows(grid)
    expect(rows).toHaveLength(1)
    expect(rows[0].errors).toEqual([])
    expect(rows[0].surveyId).toBe('SRV-001')
    expect(rows[0].panelSerials).toEqual(['PNL-1', 'PNL-2', 'PNL-3', 'PNL-4'])
    expect(rows[0].inverterSerial).toBe('INV-101')
    expect(rows[0].structureSerial).toBe('STR-201')
    expect(rows[0].otherItems).toEqual([
      { materialName: 'Bolts Set', qty: 1, unit: 'Nos', serialNos: [], requiresSerial: false },
      { materialName: '4.0 Sqmm DC Cable BLACK', qty: 10, unit: 'Mtr', serialNos: [], requiresSerial: false },
    ])
  })

  it('uses exact material_master headers and still accepts legacy friendly headers', () => {
    expect(MAPPING_TEMPLATE_HEADERS).toContain('45*45 PVC CHANNEL (Nos)')
    expect(MAPPING_TEMPLATE_HEADERS).toContain('ACDB BOX& DCDB BOX (Nos)')
    expect(MAPPING_TEMPLATE_HEADERS).toContain("1' FLEXIBLE PIPE (Nos)")

    const legacyGrid = [
      ['Service No', 'Panel 1 Serial', 'Inverter Serial', 'Structure Serial', 'PVC Channel Qty', 'Flexible Pipe Qty'],
      ['353310009', 'PNL-1', 'INV-9', 'STR-9', '2', '3'],
    ]
    const { rows } = parseMaterialMappingRows(legacyGrid)
    expect(rows).toHaveLength(1)
    expect(rows[0].errors).toEqual([])
    expect(rows[0].otherItems).toEqual([
      { materialName: '45*45 PVC CHANNEL', qty: 2, unit: 'Nos', serialNos: [], requiresSerial: false },
      { materialName: "1' FLEXIBLE PIPE", qty: 3, unit: 'Nos', serialNos: [], requiresSerial: false },
    ])
  })

  it('flags missing inverter/structure serial and duplicate serials across rows', () => {
    const grid = [
      ['Service No', 'Panel 1 Serial', 'Panel 2 Serial', 'Inverter Serial', 'Structure Serial'],
      ['353310001', 'PNL-A', 'PNL-B', 'INV-1', 'STR-1'],
      ['353310002', 'PNL-B', 'PNL-C', 'INV-1', 'STR-1'],
      ['353310003', 'PNL-D', '', '', ''],
    ]

    const { rows } = parseMaterialMappingRows(grid)
    expect(rows).toHaveLength(3)
    expect(rows[0].errors).toEqual([])
    expect(rows[1].errors.some((e) => e.includes('PNL-B'))).toBe(true)
    expect(rows[1].errors.some((e) => e.includes('INV-1'))).toBe(true)
    expect(rows[1].errors.some((e) => e.includes('STR-1'))).toBe(true)
    expect(rows[2].errors.some((e) => e.includes('Inverter Serial'))).toBe(true)
    expect(rows[2].errors.some((e) => e.includes('Structure Serial'))).toBe(true)
  })
})
