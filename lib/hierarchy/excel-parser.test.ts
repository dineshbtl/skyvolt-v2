import { describe, expect, it } from "vitest"
import { parseLocationMatrix, slugifySectionCode } from "@/lib/hierarchy/excel-parser"

describe("parseLocationMatrix", () => {
  it("parses valid section-wise rows and groups sections", () => {
    const matrix = [
      ["Section", "District", "Mandal", "Village", "Service No", "Consumer Name", "Mobile", "Contracted Load"],
      ["Kurnool Rural", "Kurnool", "Orvakal", "Uyyalawada", "SVC-001", "Ramesh", "9876543210", "2"],
      ["Kurnool Rural", "Kurnool", "Orvakal", "Kallur", "SVC-002", "Suresh", "9876543211", "3"],
      ["Nandyal East", "Nandyal", "Nandyal", "Mahanandi", "SVC-003", "Lakshmi", "9876543212", "2"],
    ]

    const res = parseLocationMatrix(matrix)
    expect(res.errors).toHaveLength(0)
    expect(res.duplicates).toHaveLength(0)
    expect(res.rows).toHaveLength(3)
    expect(res.sections).toHaveLength(2)
    expect(res.sections[0]).toMatchObject({
      name: "Kurnool Rural",
      code: "SEC-KURNOOL-RURAL",
      count: 2,
    })
    expect(res.rows[0].contractedLoad).toBe(2)
  })

  it("flags duplicates and missing required values without crashing", () => {
    const matrix = [
      ["Section", "Service No", "Consumer Name"],
      ["Sec A", "SVC-100", "Alpha"],
      ["Sec A", "svc-100", "Duplicate Alpha"],
      ["Sec A", "", "Missing Service"],
      ["", "SVC-200", "Missing Section"],
    ]

    const res = parseLocationMatrix(matrix)
    expect(res.rows).toHaveLength(1)
    expect(res.duplicates).toHaveLength(1)
    expect(res.errors).toHaveLength(2)
  })

  it("rejects sheet missing required headers", () => {
    const matrix = [
      ["District", "Village"],
      ["Kurnool", "Orvakal"],
    ]
    const res = parseLocationMatrix(matrix)
    expect(res.rows).toHaveLength(0)
    expect(res.errors[0].reason).toMatch(/Missing required header/i)
  })

  it("slugifies section codes safely", () => {
    expect(slugifySectionCode("Kurnool Rural - 1")).toBe("SEC-KURNOOL-RURAL-1")
  })
})
