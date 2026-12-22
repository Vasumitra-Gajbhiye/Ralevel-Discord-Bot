export type StudyCourse = { code: string; name: string; board: string };
export type StudySource = {
  title: string;
  publisher: string;
  course: string | null;
  kind: "syllabus" | "data" | "periodic-table" | "atomic-weights";
  years: string | null;
  edition: string | null;
  url: string;
  /** YYYY-MM-DD the link and content were last checked */
  verifiedOn: string;
};
export declare const STUDY_COURSES: Record<string, StudyCourse>;
export declare const STUDY_SOURCES: Record<string, StudySource>;
export declare function getCourseDataSources(course: string): StudySource[];
