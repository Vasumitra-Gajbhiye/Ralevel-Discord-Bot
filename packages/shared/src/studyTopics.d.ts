export type StudyTopic = {
  /** "9702-2" */
  id: string;
  course: string;
  /** Cambridge topic number, "2" */
  ref: string;
  level: "AS" | "A2";
  title: string;
  aliases: string[];
};
export declare const OTHER_TOPIC: "other";
export declare const STUDY_TOPICS: StudyTopic[];
export declare function getTopic(id: string): StudyTopic | null;
export declare function getSyllabusYears(course: string): string[];
export declare function isKnownScope(scope: { topicId: string; years: string }): boolean;
export declare function describeTopic(topic: StudyTopic): string;
