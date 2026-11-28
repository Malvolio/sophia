import type { ComponentType, ReactNode } from "react";
import type { Participant } from "@shared/participant";
import type { ViewState } from "../consultation/connection";
export interface IntroductionProps {
 readonly state: ViewState;
 readonly labels: Record<ViewState["phase"], ReactNode>;
}
export interface InterviewMode {
 readonly name: string;
 readonly openingInstruction: string;
 readonly accessError: (user: Participant) => string | null;
 readonly Introduction: ComponentType<IntroductionProps>;
 readonly assistantLabel: string;
 readonly idleLabel: string;
 readonly connectedLabel: string;
 readonly badge: string;
 readonly activeHint: string | null;
 readonly footer: string | null;
 readonly transcriptFilename: string;
 readonly demoFragments: readonly unknown[];
}
