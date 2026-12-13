import { useMe } from "@/lib/useMe";

// Words that depend on the kind of subscriber. A hostel run on its own has residents, not students,
// so its screens say "Resident" where a school's say "Student". Schools see the text unchanged.
const RESIDENT = [
  [/\bStudents\b/g, "Residents"],
  [/\bstudents\b/g, "residents"],
  [/\bStudent\b/g, "Resident"],
  [/\bstudent\b/g, "resident"],
  [/\bSTUDENTS\b/g, "RESIDENTS"],
  [/\bSTUDENT\b/g, "RESIDENT"],
];

export const residentWords = (text) => RESIDENT.reduce((value, [pattern, word]) => value.replace(pattern, word), text);

// w("Student ID") is "Resident ID" for a hostel on its own; anything that is not text is returned as is.
export function useWords() {
  const { me } = useMe();
  const residents = me?.tenantKind === "ACCOMMODATION";
  return (text) => (residents && typeof text === "string" ? residentWords(text) : text);
}
