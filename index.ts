import axios, { AxiosError } from 'axios';


const API_KEY = 'ak_990f45621a0286ae4f9accfb59e7db8554a88dd5dc713cff'; 
const BASE_URL = 'https://assessment.ksensetech.com/api';


interface Patient {
  patient_id: string;
  age: any;
  blood_pressure: any;
  temperature: any;
}


function processPatient(p: Patient) {
  let bpScore = 0;
  let tempScore = 0;
  let ageScore = 0;
  let isInvalid = false;

  const bpString = String(p.blood_pressure || "").trim();
  const bpMatch = bpString.match(/^(\d+)\/(\d+)$/);
  
  if (!bpMatch) {
    isInvalid = true;
  } else {
    const sys = parseInt(bpMatch[1]!);
    const dia = parseInt(bpMatch[2]!);

    if (sys >= 140 || dia >= 90) {
      bpScore = 4; // Stage 2
    } else if ((sys >= 130 && sys <= 139) || (dia >= 80 && dia <= 89)) {
      bpScore = 3; // Stage 1
    } else if ((sys >= 120 && sys <= 129) && dia < 80) {
      bpScore = 2; // Elevated
    } else if (sys < 120 && dia < 80) {
      bpScore = 1; // Normal
    } else {
      // Handles specific "gap" cases like 125/85 (Which is Stage 1 because Dia >= 80)
      if (dia >= 80) bpScore = 3;
      else bpScore = 2;
    }
  }

  // 2. Temperature Risk (Strict boundaries)
  const rawTemp = p.temperature;
  const temp = parseFloat(rawTemp);
  if (rawTemp === null || isNaN(temp) || (typeof rawTemp === 'string' && isNaN(Number(rawTemp)))) {
    isInvalid = true;
  } else {
    if (temp >= 101.0) tempScore = 2;
    else if (temp >= 99.6) tempScore = 1;
    else tempScore = 0;
  }

  // 3. Age Risk (Strict boundaries)
  const rawAge = p.age;
  const age = parseInt(rawAge);
  if (rawAge === null || isNaN(age) || (typeof rawAge === 'string' && !/^\d+$/.test(rawAge))) {
    isInvalid = true;
  } else {
    if (age > 65) ageScore = 2;
    else if (age >= 0) ageScore = 1; // Both <40 and 40-65 are 1pt
    else isInvalid = true; 
  }

  return {
    id: p.patient_id,
    totalRisk: bpScore + tempScore + ageScore,
    isFever: !isNaN(temp) && temp >= 99.6,
    isInvalid
  };
}


async function fetchPage(page: number, retries = 5): Promise<any> {
  try {
    const response = await axios.get(`${BASE_URL}/patients`, {
      params: { page, limit: 10 },
      headers: { 'x-api-key': API_KEY }
    });
    return response.data;
  } catch (error: any) {
    const status = error.response?.status;
    if (retries > 0 && (status === 429 || status >= 500)) {
      const wait = status === 429 ? 4000 : 1500;
      await new Promise(res => setTimeout(res, wait));
      return fetchPage(page, retries - 1);
    }
    return null; // Return null so the main loop can handle the failure gracefully
  }
}

async function run() {
  const results = { high_risk_patients: [] as string[], fever_patients: [] as string[], data_quality_issues: [] as string[] };
  let page = 1;
  let hasNext = true;

  console.log("🚀 Starting Attempt #3...");

  while (hasNext) {
    const payload = await fetchPage(page);
    
    // GUARD: Prevent "forEach of undefined"
    if (!payload || !payload.data) {
      console.error(`❌ Data missing on page ${page}. Check API/Network.`);
      break;
    }

    payload.data.forEach((p: Patient) => {
      const m = processPatient(p);
      if (m.isInvalid) results.data_quality_issues.push(m.id);
      if (m.isFever) results.fever_patients.push(m.id);
      if (m.totalRisk >= 4) results.high_risk_patients.push(m.id);
    });

    hasNext = payload.pagination?.hasNext || false;
    page++;
  }

  console.log("📊 Submitting final results...");
  try {
    const sub = await axios.post(`${BASE_URL}/submit-assessment`, results, { headers: { 'x-api-key': API_KEY } });
    console.log("✅ Final Result:", JSON.stringify(sub.data.results, null, 2));
  } catch (err: any) {
    console.error("❌ Submission Failed:", err.response?.data || err.message);
  }
}

run();