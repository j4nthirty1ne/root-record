import type { AdminCodes } from '@rr/shared';

/** The parts of a stored MoH notification that go to the civil registry. */
export interface NotificationForMoi {
  id: string;
  hospitalId: string;
  motherNid: string;
  fatherNid: string | null;
  childGender: string;
  birthAt: Date;
  placeOfDeliveryCode: string;
  parentsResidenceProvinceCode: string;
  parentsResidenceDistrictCode: string;
  parentsResidenceCommuneCode: string;
  parentsResidenceVillageCode: string;
  proposedLastNameKh: string;
  proposedFirstNameKh: string;
  proposedLastNameEn: string;
  proposedFirstNameEn: string;
}

export function parentsResidenceOf(n: NotificationForMoi): AdminCodes {
  return {
    provinceCode: n.parentsResidenceProvinceCode,
    districtCode: n.parentsResidenceDistrictCode,
    communeCode: n.parentsResidenceCommuneCode,
    villageCode: n.parentsResidenceVillageCode,
  };
}

/**
 * What MoI pulls (findBirthNotices over CamDX) when a parent asks for the birth certificate: the body MoI creates
 * its draft from. It carries the parents' residence (which decides the receiving
 * commune and becomes the place of birth) and the place of delivery (hospital id + village code, for the clerk's
 * information only). Birth weight (clinical) and the hospital name are deliberately NOT sent.
 */
export function createDraftBody(n: NotificationForMoi) {
  return {
    notificationId: n.id,
    motherIdNumber: n.motherNid,
    ...(n.fatherNid ? { fatherIdNumber: n.fatherNid } : {}),
    gender: n.childGender,
    birthAt: n.birthAt.toISOString(),
    parentsResidence: parentsResidenceOf(n),
    placeOfDelivery: { hospitalId: n.hospitalId, villageCode: n.placeOfDeliveryCode },
    lastNameKh: n.proposedLastNameKh,
    firstNameKh: n.proposedFirstNameKh,
    lastNameEn: n.proposedLastNameEn,
    firstNameEn: n.proposedFirstNameEn,
  };
}
