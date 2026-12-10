export interface ReportCardDesignSection {
  key: string;
  label: string;
  enabled: boolean;
}

/**
 * The design a school assigned to a class's grade level, resolved at render
 * time. Optional: a card with no assignment renders exactly as it always has.
 */
export interface ReportCardDesign {
  template_id: string;
  name: string;
  colors: {
    primary: string;
    accent: string;
    text: string;
  };
  /** Ordered sections; a non-empty list is authoritative (missing = hidden). */
  sections: ReportCardDesignSection[];
}

export interface ReportCardData {
  school: {
    name: string;
    logo_url: string | null;
    address: string | null;
    phone?: string | null;
    email?: string | null;
    motto?: string | null;
  };
  student: {
    name: string;
    admission_no: string;
    photo_url: string | null;
    gender?: string | null;
    dob?: string | null;
  };
  classInfo: {
    className: string;
    position: number | null;
    totalStudents: number;
  };
  termInfo: {
    session: string;
    term: string;
  };
  academic: {
    assessmentComponents: Array<{ id: string; name: string; max_score: number; order: number }>;
    subjects: Array<{
      id: string;
      name: string;
      total_score: number | null;
      grade: string;
      remark: string | null;
      component_scores: Record<string, number | null>;
    }>;
    grandTotal: number;
    average: number;
    overallGrade: string;
    maxPossibleTotal: number;
  };
  attendance: {
    daysOpened: number | null;
    daysPresent: number | null;
    daysAbsent: number | null;
  };
  traits: {
    psychomotor: Array<{ name: string; score: string | number }>;
    affective: Array<{ name: string; score: string | number }>;
  };
  remarks: {
    teacher: string | null;
    admin: string | null;
  };
  gradingScales: Array<{
    grade: string;
    minimum_score: number;
    maximum_score: number;
    remark: string | null;
  }>;
  isDraft?: boolean;
  /** The design assigned to this student's grade level, when there is one. */
  design?: ReportCardDesign | null;
  settings?: {
    show_position: boolean;
    show_average: boolean;
    show_attendance: boolean;
    show_psychomotor: boolean;
    show_affective: boolean;
    show_teacher_remark: boolean;
    show_admin_remark: boolean;
    show_grading_key: boolean;
    show_photo: boolean;
    show_gender: boolean;
    show_dob: boolean;
    show_component_scores: boolean;
    /** Printed in the VACATION box when set (migration 099). */
    vacation_date?: string | null;
    /** Printed in the RESUMPTION box when set (migration 099). */
    resumption_date?: string | null;
  };
}
