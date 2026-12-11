import { VitalSignBox } from '../types/pathology';

export type RangeStatus = 'EMPTY' | 'INFO' | 'NORMAL' | 'HIGH' | 'LOW';

export interface VitalEvaluation {
  vitalId: string;
  label: string;
  value: string;
  unit: string;
  normalRange: string;
  status: RangeStatus;
  shortTag: string;
  finding: string;
  suggestion: string;
}

export interface ReportRangeSummary {
  evaluations: Record<string, VitalEvaluation>;
  evaluatedCount: number;
  normalCount: number;
  highCount: number;
  lowCount: number;
  abnormalItems: VitalEvaluation[];
  allNormal: boolean;
  autoRemarksText: string;
}

interface RangeBounds {
  min?: number;
  max?: number;
  isBp?: boolean;
  sysMin?: number;
  sysMax?: number;
  diaMin?: number;
  diaMax?: number;
}

/**
 * Parse clinical reference intervals like:
 *  - "18.5 – 24.9"
 *  - "60 – 100 bpm"
 *  - "10% – 25%"
 *  - "95% – 100%"
 *  - "97.5 – 99.0 °F"
 *  - "Level 1 – 9"
 *  - "120 / 80 mmHg" (Blood Pressure)
 *  - "< 90 cm" or "≤ 100"
 *  - "> 40" or "≥ 95"
 */
function parseNormalRange(label: string, normalRange: string): RangeBounds | null {
  const lowerLabel = label.toLowerCase();
  const lowerRange = normalRange.toLowerCase().trim();

  // Blood Pressure special handling (e.g. "120 / 80 mmHg" or "90-120 / 60-80")
  if (
    lowerLabel.includes('blood pressure') ||
    lowerLabel.includes('(bp)') ||
    lowerLabel === 'bp' ||
    /\d+\s*\/\s*\d+/.test(lowerRange)
  ) {
    if (lowerLabel.includes('vision') || lowerRange.includes('6/6')) {
      return null;
    }
    const bpMatch = lowerRange.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
    if (bpMatch) {
      const targetSys = parseFloat(bpMatch[1]);
      const targetDia = parseFloat(bpMatch[2]);
      return {
        isBp: true,
        sysMin: Math.min(90, targetSys - 30),
        sysMax: Math.max(125, targetSys + 5),
        diaMin: Math.min(60, targetDia - 20),
        diaMax: Math.max(84, targetDia + 4),
      };
    }
    return {
      isBp: true,
      sysMin: 90,
      sysMax: 125,
      diaMin: 60,
      diaMax: 84,
    };
  }

  // Standard min - max range (supports -, –, —, to)
  const rangeMatch = lowerRange.match(
    /(\d+(?:\.\d+)?)\s*(?:%|kg|cm|bpm|°f|°c|kcal)?\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)/i
  );
  if (rangeMatch) {
    const min = parseFloat(rangeMatch[1]);
    const max = parseFloat(rangeMatch[2]);
    if (!isNaN(min) && !isNaN(max) && max >= min) {
      return { min, max };
    }
  }

  // Upper bound only ("< 90", "≤ 90")
  const maxOnlyMatch = lowerRange.match(/(?:<=|≤|<)\s*(\d+(?:\.\d+)?)/);
  if (maxOnlyMatch) {
    const max = parseFloat(maxOnlyMatch[1]);
    if (!isNaN(max)) return { max };
  }

  // Lower bound only ("> 50", "≥ 95")
  const minOnlyMatch = lowerRange.match(/(?:>=|≥|>)\s*(\d+(?:\.\d+)?)/);
  if (minOnlyMatch) {
    const min = parseFloat(minOnlyMatch[1]);
    if (!isNaN(min)) return { min };
  }

  return null;
}

function getSpecificSuggestion(
  label: string,
  status: 'HIGH' | 'LOW',
  value: string,
  unit: string,
  normalRange: string
): { finding: string; suggestion: string } {
  const l = label.toLowerCase();
  const unitSuffix = unit ? ` ${unit}` : '';
  const directionWord = status === 'HIGH' ? 'above' : 'below';
  const finding = `${label} (${value}${unitSuffix}) is ${directionWord} normal limit (${normalRange}).`;

  if (l.includes('bmi') || l.includes('body mass')) {
    return {
      finding,
      suggestion:
        status === 'HIGH'
          ? 'Maintain balanced portion control, increase daily aerobic exercise (30–45 min), and track weight monthly.'
          : 'Increase nutrient-dense protein and healthy calorie intake; consult a nutritionist for healthy weight gain.',
    };
  }

  if (l.includes('blood pressure') || l.includes('(bp)') || l === 'bp') {
    return {
      finding,
      suggestion:
        status === 'HIGH'
          ? 'Reduce dietary sodium, practice calm breathing, recheck BP after 10 minutes of rest, and advise medical follow-up.'
          : 'Ensure adequate hydration and electrolyte intake; sit or lie down if dizzy and recheck BP shortly.',
    };
  }

  if (l.includes('pulse') || l.includes('heart rate')) {
    return {
      finding,
      suggestion:
        status === 'HIGH'
          ? 'Rest quietly for 5–10 minutes, hydrate well, avoid caffeine/strenuous activity, and recheck pulse.'
          : 'If not a trained endurance athlete or if experiencing fatigue/dizziness, advise routine clinical check-up.',
    };
  }

  if (l.includes('spo2') || l.includes('spo₂') || l.includes('oxygen')) {
    return {
      finding,
      suggestion:
        status === 'LOW'
          ? 'Verify finger sensor placement on a warm hand, take slow deep breaths, and seek prompt medical evaluation if still <95%.'
          : 'Oxygen reading exceeds 100% scale; please verify oximeter reading.',
    };
  }

  if (l.includes('temp')) {
    return {
      finding,
      suggestion:
        status === 'HIGH'
          ? 'Elevated temperature detected — advise rest, ample oral fluids, temperature recheck in 1 hour, and medical advice if persistent.'
          : 'Slightly low reading — ensure thermometer placement is accurate and keep warm; recheck in 15 minutes.',
    };
  }

  if (l.includes('body fat') || l.includes('subcutaneous')) {
    return {
      finding,
      suggestion:
        status === 'HIGH'
          ? 'Focus on regular cardio plus strength training and reduce refined sugars for improved body composition.'
          : 'Ensure sufficient healthy fats and balanced energy intake to support endurance and recovery.',
    };
  }

  if (l.includes('visceral')) {
    return {
      finding,
      suggestion:
        status === 'HIGH'
          ? 'Prioritize high-fiber whole foods, regular brisk walking/cardio, and reduced sugary beverages to lower visceral fat.'
          : 'Visceral fat level is below standard scale; verify measurement device calibration.',
    };
  }

  if (l.includes('muscle')) {
    return {
      finding,
      suggestion:
        status === 'LOW'
          ? 'Incorporate bodyweight or resistance exercises 3×/week alongside adequate daily protein intake.'
          : 'High lean skeletal muscle mass — great athletic conditioning; maintain hydration and recovery.',
    };
  }

  if (l.includes('bmr') || l.includes('metabolic')) {
    return {
      finding,
      suggestion:
        status === 'LOW'
          ? 'Support metabolism with strength activity, regular meal timing, and good sleep hygiene.'
          : 'Higher metabolic demand — ensure sufficient balanced calories and hydration to match activity.',
    };
  }

  if (l.includes('water') || l.includes('hydration')) {
    return {
      finding,
      suggestion:
        status === 'LOW'
          ? 'Increase daily water intake steadily throughout the day, especially before and after physical activity.'
          : 'Hydration percentage is above average range; verify scale reading and electrolyte balance.',
    };
  }

  if (l.includes('waist') || l.includes('whr')) {
    return {
      finding,
      suggestion:
        status === 'HIGH'
          ? 'Add core mobility, brisk walking, and balanced fiber-rich meals to improve waist measurement.'
          : 'Measurement is below reference threshold; verify tape placement.',
    };
  }

  if (l.includes('respiratory')) {
    return {
      finding,
      suggestion:
        status === 'HIGH'
          ? 'Recheck breathing rate after calm rest; consult a healthcare professional if rapid breathing continues.'
          : 'Recheck breathing rate calmly; consult a healthcare professional if feeling short of breath or drowsy.',
    };
  }

  return {
    finding,
    suggestion:
      status === 'HIGH'
        ? `Value is above the normal reference limit (${normalRange}). Recommend re-checking reading and monitoring closely.`
        : `Value is below the normal reference limit (${normalRange}). Recommend re-checking reading and reviewing nutrition/recovery.`,
  };
}

export function evaluateVital(vital: VitalSignBox): VitalEvaluation {
  const rawVal = (vital.value || '').trim();
  if (!rawVal) {
    return {
      vitalId: vital.id,
      label: vital.label,
      value: '',
      unit: vital.unit,
      normalRange: vital.normalRange,
      status: 'EMPTY',
      shortTag: '',
      finding: '',
      suggestion: '',
    };
  }

  const bounds = parseNormalRange(vital.label, vital.normalRange);
  if (!bounds) {
    return {
      vitalId: vital.id,
      label: vital.label,
      value: rawVal,
      unit: vital.unit,
      normalRange: vital.normalRange,
      status: 'INFO',
      shortTag: 'RECORDED',
      finding: `${vital.label} recorded as ${rawVal}.`,
      suggestion: '',
    };
  }

  // Blood Pressure Evaluation
  if (bounds.isBp) {
    const bpValMatch = rawVal.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
    if (!bpValMatch) {
      return {
        vitalId: vital.id,
        label: vital.label,
        value: rawVal,
        unit: vital.unit,
        normalRange: vital.normalRange,
        status: 'INFO',
        shortTag: 'RECORDED',
        finding: '',
        suggestion: '',
      };
    }

    const sys = parseFloat(bpValMatch[1]);
    const dia = parseFloat(bpValMatch[2]);
    const isHigh =
      (bounds.sysMax !== undefined && sys > bounds.sysMax) ||
      (bounds.diaMax !== undefined && dia > bounds.diaMax);
    const isLow =
      (bounds.sysMin !== undefined && sys < bounds.sysMin) ||
      (bounds.diaMin !== undefined && dia < bounds.diaMin);

    if (isHigh) {
      const { finding, suggestion } = getSpecificSuggestion(
        vital.label,
        'HIGH',
        rawVal,
        vital.unit,
        vital.normalRange
      );
      return {
        vitalId: vital.id,
        label: vital.label,
        value: rawVal,
        unit: vital.unit,
        normalRange: vital.normalRange,
        status: 'HIGH',
        shortTag: 'HIGH',
        finding,
        suggestion,
      };
    }

    if (isLow) {
      const { finding, suggestion } = getSpecificSuggestion(
        vital.label,
        'LOW',
        rawVal,
        vital.unit,
        vital.normalRange
      );
      return {
        vitalId: vital.id,
        label: vital.label,
        value: rawVal,
        unit: vital.unit,
        normalRange: vital.normalRange,
        status: 'LOW',
        shortTag: 'LOW',
        finding,
        suggestion,
      };
    }

    return {
      vitalId: vital.id,
      label: vital.label,
      value: rawVal,
      unit: vital.unit,
      normalRange: vital.normalRange,
      status: 'NORMAL',
      shortTag: 'NORMAL',
      finding: `${vital.label} is within normal range.`,
      suggestion: '',
    };
  }

  // Standard Numeric Value Evaluation
  const numMatch = rawVal.match(/-?\d+(?:\.\d+)?/);
  if (!numMatch) {
    return {
      vitalId: vital.id,
      label: vital.label,
      value: rawVal,
      unit: vital.unit,
      normalRange: vital.normalRange,
      status: 'INFO',
      shortTag: 'RECORDED',
      finding: '',
      suggestion: '',
    };
  }

  const numVal = parseFloat(numMatch[0]);
  if (bounds.max !== undefined && numVal > bounds.max) {
    const { finding, suggestion } = getSpecificSuggestion(
      vital.label,
      'HIGH',
      rawVal,
      vital.unit,
      vital.normalRange
    );
    return {
      vitalId: vital.id,
      label: vital.label,
      value: rawVal,
      unit: vital.unit,
      normalRange: vital.normalRange,
      status: 'HIGH',
      shortTag: 'HIGH',
      finding,
      suggestion,
    };
  }

  if (bounds.min !== undefined && numVal < bounds.min) {
    const { finding, suggestion } = getSpecificSuggestion(
      vital.label,
      'LOW',
      rawVal,
      vital.unit,
      vital.normalRange
    );
    return {
      vitalId: vital.id,
      label: vital.label,
      value: rawVal,
      unit: vital.unit,
      normalRange: vital.normalRange,
      status: 'LOW',
      shortTag: 'LOW',
      finding,
      suggestion,
    };
  }

  return {
    vitalId: vital.id,
    label: vital.label,
    value: rawVal,
    unit: vital.unit,
    normalRange: vital.normalRange,
    status: 'NORMAL',
    shortTag: 'NORMAL',
    finding: `${vital.label} is normal.`,
    suggestion: '',
  };
}

export function evaluateAllVitals(vitals: VitalSignBox[]): ReportRangeSummary {
  const evaluations: Record<string, VitalEvaluation> = {};
  let evaluatedCount = 0;
  let normalCount = 0;
  let highCount = 0;
  let lowCount = 0;
  const abnormalItems: VitalEvaluation[] = [];

  for (const vital of vitals) {
    const ev = evaluateVital(vital);
    evaluations[vital.id] = ev;
    if (ev.status === 'NORMAL') {
      evaluatedCount++;
      normalCount++;
    } else if (ev.status === 'HIGH') {
      evaluatedCount++;
      highCount++;
      abnormalItems.push(ev);
    } else if (ev.status === 'LOW') {
      evaluatedCount++;
      lowCount++;
      abnormalItems.push(ev);
    }
  }

  const allNormal = evaluatedCount > 0 && abnormalItems.length === 0;

  let autoRemarksText = '';
  if (allNormal) {
    autoRemarksText =
      'All parameters are normal and within standard reference limits.';
  } else if (abnormalItems.length > 0) {
    autoRemarksText = abnormalItems
      .map(
        (item) =>
          `[${item.shortTag}] ${item.finding} Suggestion: ${item.suggestion}`
      )
      .join('\n');
  }

  return {
    evaluations,
    evaluatedCount,
    normalCount,
    highCount,
    lowCount,
    abnormalItems,
    allNormal,
    autoRemarksText,
  };
}
