import { describe, expect, it } from 'vitest'
import { findOnMap } from '../sites.js'

describe('finding who is where on the map', () => {
  const exhibitors = [
    { id: 'a', brand: 'Angati', manager: 'براءة سالم', phone: '+968 9123 4567' },
    { id: 'b', brand: 'Rwa.brand', manager: 'روان', phone: '94677750' },
    { id: 'c', brand: 'لا موقع', manager: 'سعيد' },
  ]
  const sites = [
    { id: 's3', number: 3, exhibitor_id: 'b' },
    { id: 's29', number: 29, exhibitor_id: 'a' },
    { id: 's6', number: 6, exhibitor_id: 'a' },
    { id: 's19', number: 19, exhibitor_id: null },
  ]
  it('finds a manager whatever the hamza or taa marbuta', () => {
    const [r] = findOnMap(exhibitors, sites, 'برائه')
    expect(r.exhibitor.id).toBe('a')
    expect(r.sites.map((s) => s.number)).toEqual([6, 29])
  })
  it('finds a brand ignoring case, and a phone by its digits', () => {
    expect(findOnMap(exhibitors, sites, 'angati')[0].exhibitor.id).toBe('a')
    expect(findOnMap(exhibitors, sites, '٩٤٦٧٧')[0].exhibitor.id).toBe('b')
  })
  it('finds a site by number, free ones too', () => {
    expect(findOnMap(exhibitors, sites, '3')[0].exhibitor.id).toBe('b')
    expect(findOnMap(exhibitors, sites, '19')).toEqual([{ exhibitor: null, sites: [sites[3]] }])
  })
  it('lists a participant without a site, and nothing for an empty query', () => {
    expect(findOnMap(exhibitors, sites, 'سعيد')[0].sites).toEqual([])
    expect(findOnMap(exhibitors, sites, '  ')).toEqual([])
  })
})
