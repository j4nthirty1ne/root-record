import { mrzCheckDigit, nationalIdExpiry, nationalIdMrz, td1Mrz } from './index';

describe('national ID card', () => {
  it('computes ICAO 9303 check digits', () => {
    expect(mrzCheckDigit('D23145890')).toBe('7');
    expect(mrzCheckDigit('740812')).toBe('2');
    expect(mrzCheckDigit('120415')).toBe('9');
    expect(mrzCheckDigit('<<<')).toBe('0');
  });

  it('reproduces the ICAO 9303 TD1 specimen (Utopia)', () => {
    expect(
      td1Mrz({
        documentCode: 'I',
        issuingState: 'UTO',
        documentNumber: 'D23145890',
        dob: '1974-08-12',
        sex: 'F',
        expiry: '2012-04-15',
        nationality: 'UTO',
        surname: 'ERIKSSON',
        givenNames: 'ANNA MARIA',
      }),
    ).toEqual(['I<UTOD231458907<<<<<<<<<<<<<<<', '7408122F1204159UTO<<<<<<<<<<<6', 'ERIKSSON<<ANNA<MARIA<<<<<<<<<<']);
  });

  it('writes a Cambodian card: IDKHM, 9-digit number, three lines of 30', () => {
    const mrz = nationalIdMrz({
      nid: '100000001',
      dob: '1995-03-12',
      gender: 'F',
      expiredDate: '2032-04-18',
      nationality: 'KHM',
      lastNameEn: 'SOK',
      firstNameEn: 'CHANNARY',
    });
    expect(mrz.map((l) => l.length)).toEqual([30, 30, 30]);
    expect(mrz[0]).toBe('IDKHM1000000018<<<<<<<<<<<<<<<');
    expect(mrz[1].startsWith('9503124F3204186KHM<<<<<<<<<<<')).toBe(true);
    expect(mrz[2]).toBe('SOK<<CHANNARY<<<<<<<<<<<<<<<<<');
  });

  it('turns spaces, hyphens and accents in Latin names into MRZ characters, cut at 30', () => {
    const [, , name] = nationalIdMrz({
      nid: '100000002',
      dob: '2000-01-01',
      gender: 'M',
      expiredDate: '2030-01-01',
      nationality: 'KHM',
      lastNameEn: 'Lê-Văn',
      firstNameEn: 'SOPHEAK VISAL RATANAK MONY',
    });
    expect(name).toBe('LE<VAN<<SOPHEAK<VISAL<RATANAK<');
  });

  it('expires ten years after issue', () => {
    expect(nationalIdExpiry('2026-12-10')).toBe('2036-12-10');
  });
});
