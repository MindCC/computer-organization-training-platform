export const VALUE_ADDED_MODULE_ID = "instruction-system";
export const VALUE_ADDED_ROUNDS = ["pre", "post", "transfer"];

const forms = {
  A: [
    {
      id: "A1",
      section: "概念",
      type: "choice",
      stem: "某教学机采用16位定长指令，格式为[操作码6位|寻址方式2位|形式地址/寄存器号8位]。取指后三个字段均已读出；要判断末字段是立即数、内存地址还是寄存器号，首先应查看哪个字段？",
      options: ["操作码字段", "寻址方式字段", "形式地址/寄存器号字段", "16位指令字长"],
      answer: 1,
      explanation: "寻址方式字段解释地址/寄存器号字段的含义；操作码规定执行什么操作，指令字长本身不决定寻址方式。",
      points: 10,
    },
    {
      id: "A2",
      section: "概念",
      type: "choice",
      stem: "某教学机采用24位定长指令，格式为[操作码5位|寻址方式3位|形式地址?位]。形式地址按无符号二进制整数解释。该字段的宽度及可表示的形式地址范围分别是？",
      options: [
        "16位，0～65535",
        "16位，0～65536",
        "13位，0～8191",
        "16位，-32768～32767",
      ],
      answer: 0,
      explanation: "形式地址字段宽度=24-5-3=16位；16位无符号整数共有2^16=65536种编码，范围为0～65535。",
      points: 10,
    },
    {
      id: "A3",
      section: "规则应用",
      type: "number",
      stem: "一条20位指令字用十六进制表示为0x5A123，字段从高位到低位为[操作码4位|寻址方式2位|寄存器2位|形式地址12位]。按给定字段边界拆分该指令字，形式地址字段的十进制值是多少？",
      answer: 291,
      explanation: "形式地址占最低12位，即低3位十六进制数字0x123；0x123=1×256+2×16+3=291。",
      points: 10,
    },
    {
      id: "A4",
      section: "规则应用",
      type: "number",
      stem: "某教学机采用16位定长指令，基础格式为[基础操作码4位|地址字段12位]。规定基础操作码1111保留为扩展操作码窗口，其余编码均用于不扩展的基础指令。该格式最多可表示多少条此类基础指令？",
      answer: 15,
      explanation: "4位基础操作码原有2^4=16种编码，保留1111作为扩展窗口后，基础指令可用16-1=15种编码。",
      points: 10,
    },
    {
      id: "A5",
      section: "规则应用",
      type: "choice",
      stem: "教学机按字节编址，四条LOAD指令均采用[操作码|寻址方式|地址/寄存器号]格式且字段已译码。已知R2=64，M[64]=24，M[24]=48，M[96]=72。下列关于送入累加器的操作数的描述，哪项正确？",
      options: [
        "立即寻址LOAD #48：操作数是24",
        "直接寻址LOAD 64：操作数是24",
        "寄存器寻址LOAD R2：操作数是24",
        "寄存器间接寻址LOAD (R2)：操作数是48",
      ],
      answer: 1,
      explanation: "立即寻址的操作数为48；直接寻址读取M[64]=24；寄存器寻址的操作数为R2=64；寄存器间接寻址读取M[R2]=M[64]=24。",
      points: 10,
    },
    {
      id: "A6",
      section: "规则应用",
      type: "number",
      stem: "一条LOAD指令的格式为[操作码|寻址方式|形式地址]，已译码为间接寻址，形式地址A=100。已知M[100]=140，M[140]=36。间接寻址只进行一次地址间接，最终送入累加器的操作数是多少？",
      answer: 36,
      explanation: "有效地址EA=M[A]=M[100]=140，操作数=M[EA]=M[140]=36。",
      points: 10,
    },
    {
      id: "A7",
      section: "仿真前预测",
      type: "number",
      stem: "仿真执行前，一条LOAD指令已译码为基址寻址，格式为[操作码|寻址方式|基址寄存器|位移量]。基址寄存器RB=120，位移量D=24，并规定EA=RB+D。已知M[144]=57。预测最终送入累加器的操作数。",
      answer: 57,
      explanation: "EA=RB+D=120+24=144，操作数=M[144]=57。",
      points: 10,
    },
    {
      id: "A8",
      section: "仿真前预测",
      type: "number",
      stem: "仿真执行前，一条LOAD指令已译码为变址寻址，格式为[操作码|寻址方式|位移量]，位移量D=20，变址寄存器X=12，并规定EA=D+X。已知M[32]=45。预测最终送入累加器的操作数。",
      answer: 45,
      explanation: "EA=20+12=32，操作数=M[32]=45。",
      points: 10,
    },
    {
      id: "A9",
      section: "新情境迁移",
      type: "number",
      stem: "某LOAD指令位于地址200，占2字节，采用相对寻址，位移字段为带符号数-30；取指后PC已指向下一条指令。已知M[172]=58。以取指后的PC为基准，最终送入累加器的操作数是多少？",
      answer: 58,
      explanation: "取指后PC=200+2=202，EA=202+(-30)=172，操作数=M[172]=58。",
      points: 10,
    },
    {
      id: "A10",
      section: "新情境迁移",
      type: "number",
      stem: "某未见过的24位教学指令格式为[操作码4位|寻址方式4位|基址寄存器4位|形式地址12位]。指令字0x2B3140中，操作码2表示LOAD，寻址方式编码B表示“基址+零扩展形式地址”，并规定EA=R[基址]+形式地址。已知R3=96，M[416]=69。最终送入累加器的操作数是多少？",
      answer: 69,
      explanation: "指令字拆出基址寄存器编号3，低12位形式地址为0x140=320；EA=R3+320=96+320=416，操作数=M[416]=69。",
      points: 10,
    },
  ],
  B: [
    {
      id: "B1",
      section: "概念",
      type: "choice",
      stem: "某控制器采用20位定长指令，格式为[操作码6位|寻址方式4位|形式地址/寄存器号10位]。三个字段均已从指令寄存器读出；要区分末字段表示立即数、直接地址还是寄存器号，应依据哪个字段？",
      options: ["操作码字段", "寻址方式字段", "形式地址/寄存器号字段", "20位指令字长"],
      answer: 1,
      explanation: "寻址方式字段规定末字段的解释规则；操作码、地址字段内容和指令总位数都不能替代该规则。",
      points: 10,
    },
    {
      id: "B2",
      section: "概念",
      type: "choice",
      stem: "某控制器采用28位定长指令，格式为[操作码6位|寻址方式4位|形式地址?位]。形式地址按无符号二进制整数解释。该字段的宽度及可编码的不同形式地址个数分别是？",
      options: [
        "22位，4194304个",
        "16位，65536个",
        "18位，262144个",
        "18位，262143个",
      ],
      answer: 2,
      explanation: "形式地址字段宽度=28-6-4=18位；18位无符号整数可编码2^18=262144个不同形式地址。",
      points: 10,
    },
    {
      id: "B3",
      section: "规则应用",
      type: "number",
      stem: "一条24位指令字用十六进制表示为0x6C2B3A，字段从高位到低位为[操作码6位|寻址方式2位|寄存器4位|形式地址12位]。按给定字段边界拆分该指令字，形式地址字段的十进制值是多少？",
      answer: 2874,
      explanation: "形式地址位于最低12位，即低3位十六进制数字0xB3A；0xB3A=11×256+3×16+10=2874。",
      points: 10,
    },
    {
      id: "B4",
      section: "规则应用",
      type: "number",
      stem: "某控制器采用24位定长指令，基础格式为[基础操作码5位|寻址方式3位|地址字段16位]。规定基础操作码11110和11111分别保留为两个扩展操作码窗口，其余编码均用于不扩展的基础指令。该格式最多可表示多少条此类基础指令？",
      answer: 30,
      explanation: "5位基础操作码原有2^5=32种编码，保留11110和11111两个扩展窗口后，基础指令可用32-2=30种编码。",
      points: 10,
    },
    {
      id: "B5",
      section: "规则应用",
      type: "choice",
      stem: "控制器按字节编址，四条LOAD指令均采用[操作码|寻址方式|地址/寄存器号]格式且字段已译码。已知R3=80，M[80]=32，M[32]=56，M[120]=90。下列关于送入累加器的操作数的描述，哪项正确？",
      options: [
        "立即寻址LOAD #56：操作数是32",
        "寄存器寻址LOAD R3：操作数是32",
        "直接寻址LOAD 80：操作数是32",
        "寄存器间接寻址LOAD (R3)：操作数是56",
      ],
      answer: 2,
      explanation: "立即寻址的操作数为56；寄存器寻址的操作数为R3=80；直接寻址读取M[80]=32；寄存器间接寻址读取M[R3]=M[80]=32。",
      points: 10,
    },
    {
      id: "B6",
      section: "规则应用",
      type: "number",
      stem: "一条LOAD指令的格式为[操作码|寻址方式|形式地址]，已译码为间接寻址，形式地址A=200。已知M[200]=260，M[260]=54。间接寻址只进行一次地址间接，最终送入累加器的操作数是多少？",
      answer: 54,
      explanation: "有效地址EA=M[A]=M[200]=260，操作数=M[EA]=M[260]=54。",
      points: 10,
    },
    {
      id: "B7",
      section: "仿真前预测",
      type: "number",
      stem: "仿真执行前，一条LOAD指令已译码为基址寻址，格式为[操作码|寻址方式|基址寄存器|位移量]。基址寄存器RB=210，带符号位移量D=-30，并规定EA=RB+D。已知M[180]=64。预测最终送入累加器的操作数。",
      answer: 64,
      explanation: "EA=RB+D=210+(-30)=180，操作数=M[180]=64。",
      points: 10,
    },
    {
      id: "B8",
      section: "仿真前预测",
      type: "number",
      stem: "仿真执行前，一条LOAD指令已译码为变址寻址，格式为[操作码|寻址方式|位移量]，位移量D=36，变址寄存器X=9，并规定EA=D+X。已知M[45]=63。预测最终送入累加器的操作数。",
      answer: 63,
      explanation: "EA=36+9=45，操作数=M[45]=63。",
      points: 10,
    },
    {
      id: "B9",
      section: "新情境迁移",
      type: "number",
      stem: "某LOAD指令位于地址300，占4字节，采用相对寻址，位移字段为带符号数-44；取指后PC已指向下一条指令。已知M[260]=76。以取指后的PC为基准，最终送入累加器的操作数是多少？",
      answer: 76,
      explanation: "取指后PC=300+4=304，EA=304+(-44)=260，操作数=M[260]=76。",
      points: 10,
    },
    {
      id: "B10",
      section: "新情境迁移",
      type: "number",
      stem: "某未见过的24位教学指令格式为[操作码4位|寻址方式4位|变址寄存器4位|位移量12位]。指令字0x4D5360中，操作码4表示LOAD，寻址方式编码D表示“变址寄存器+零扩展位移量”，并规定EA=R[变址]+位移量。已知R5=48，M[912]=95。最终送入累加器的操作数是多少？",
      answer: 95,
      explanation: "指令字拆出变址寄存器编号5，低12位位移量为0x360=864；EA=R5+864=48+864=912，操作数=M[912]=95。",
      points: 10,
    },
  ],
  T: [
    {
      id: "T1",
      section: "新情境迁移",
      type: "number",
      stem: "未见过的24位教学指令格式为[操作码4位|寻址方式4位|基址寄存器4位|变址寄存器4位|位移8位]。字段已译码为LDR、基址+比例变址、R1、R2、D=20；规则为EA=R基址+R变址×比例+D。已知R1=100，R2=6，比例=4，M[144]=81。操作数是多少？",
      answer: 81,
      explanation: "EA=100+6×4+20=144，操作数=M[144]=81。",
      points: 25,
    },
    {
      id: "T2",
      section: "新情境迁移",
      type: "number",
      stem: "未见过的32位教学指令格式为[操作码8位|寻址方式4位|寄存器4位|位移16位]。字段已译码为LOAD、前减量寄存器间接、R5、D=0；规则为EA=R5-4+D，访存宽度为4字节。已知R5=40，M[36]=67。最终操作数是多少？",
      answer: 67,
      explanation: "EA=40-4+0=36，操作数=M[36]=67。",
      points: 25,
    },
    {
      id: "T3",
      section: "新情境迁移",
      type: "number",
      stem: "未见过的20位教学指令格式为[操作码6位|寻址方式4位|变址寄存器4位|形式地址6位]。字段已译码为LOAD、变址双重间接、R2、A=50；规则依次为P1=A+R2，P2=M[P1]，EA=M[P2]。已知R2=6，M[56]=120，M[120]=160，M[160]=92。最终操作数是多少？",
      answer: 92,
      explanation: "P1=50+6=56，P2=M[56]=120，EA=M[120]=160，操作数=M[160]=92。",
      points: 25,
    },
    {
      id: "T4",
      section: "新情境迁移",
      type: "number",
      stem: "未见过的24位教学指令格式为[操作码4位|寻址方式4位|变址寄存器4位|位移12位]。一条指令位于地址500且占4字节，字段已译码为LOAD、相对+比例变址、R4、D=-20；规则为EA=取指后PC+R4×比例+D。已知R4=3，比例=8，M[508]=73。最终操作数是多少？",
      answer: 73,
      explanation: "取指后PC=500+4=504，EA=504+3×8-20=508，操作数=M[508]=73。",
      points: 25,
    },
  ],
};

export function formIdForRound(formOrder, round) {
  if (formOrder !== "AB" && formOrder !== "BA") {
    throw invalid("试卷顺序无效，应为AB或BA。");
  }
  if (!VALUE_ADDED_ROUNDS.includes(round)) {
    throw invalid("评价轮次无效，应为pre、post或transfer。");
  }
  if (round === "transfer") return "T";
  if (round === "pre") return formOrder === "AB" ? "A" : "B";
  return formOrder === "AB" ? "B" : "A";
}

export function getEvaluationQuestions(formId) {
  return questionsFor(formId).map(({ answer, explanation, ...question }) => ({
    ...question,
    ...(question.options ? { options: [...question.options] } : {}),
  }));
}

export function gradeEvaluationRound(formId, answers) {
  const questions = questionsFor(formId);
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) {
    throw invalid("答案必须是以题号为键的对象。");
  }

  const knownIds = new Set(questions.map((question) => question.id));
  for (const questionId of Object.keys(answers)) {
    if (!knownIds.has(questionId)) throw invalid(`未知题号：${questionId}。`);
  }

  const normalizedAnswers = {};
  const results = questions.map((question) => {
    if (!Object.hasOwn(answers, question.id)) {
      throw invalid(`题目${question.id}必答，存在缺答。`);
    }
    const studentAnswer = normalizeAnswer(question, answers[question.id]);
    normalizedAnswers[question.id] = studentAnswer;
    const correct = question.type === "choice"
      ? studentAnswer === question.answer
      : Math.abs(studentAnswer - question.answer) <= 1e-9 + Number.EPSILON;
    return {
      questionId: question.id,
      correct,
      earned: correct ? question.points : 0,
      points: question.points,
      studentAnswer,
      explanation: question.explanation,
    };
  });

  return {
    score: results.reduce((total, result) => total + result.earned, 0),
    totalScore: 100,
    normalizedAnswers,
    results,
  };
}

export function getFormBlueprint(formId) {
  return questionsFor(formId).map(({ id, section, points }) => ({ id, section, points }));
}

function questionsFor(formId) {
  if (typeof formId !== "string" || !Object.hasOwn(forms, formId)) {
    throw invalid("试卷编号无效，应为A、B或T。");
  }
  return forms[formId];
}

function normalizeAnswer(question, value) {
  if ((typeof value !== "string" && typeof value !== "number") ||
      (typeof value === "string" && value.trim() === "")) {
    throw invalid(`题目${question.id}的答案格式无效。`);
  }
  const normalized = typeof value === "number" ? value : Number(value.trim());
  if (!Number.isFinite(normalized)) {
    throw invalid(`题目${question.id}的答案必须是有限数值。`);
  }
  if (question.type === "choice" &&
      (!Number.isInteger(normalized) || normalized < 0 || normalized >= question.options.length)) {
    throw invalid(`题目${question.id}的选项索引无效。`);
  }
  return normalized;
}

function invalid(message) {
  return Object.assign(new Error(message), { status: 400 });
}
