from pathlib import Path
import re
from docx import Document
from docx.shared import Cm, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_CELL_VERTICAL_ALIGNMENT
from docx.enum.style import WD_STYLE_TYPE
from docx.oxml import OxmlElement
from docx.oxml.ns import qn

BASE=Path(r'D:\workspace\zcyl_training\deliverables\course-value-evaluation-2026-11-02')
OUT=BASE/'output'/'计算机组成原理B课程增值评价实施方案_含70比30综合增值示例.docx'
IMG=BASE/'inspection'
SOURCE=Path(r'D:\教学相关\2026秋\01_课程教学\计算机组成原理B\增值评价\计算机组成原理B课程增值评价实施方案.docx')
src=Document(SOURCE)
OUT.parent.mkdir(parents=True,exist_ok=True)

d=Document()
sec=d.sections[0]
sec.page_width=Cm(21);sec.page_height=Cm(29.7)
sec.top_margin=Cm(2.5);sec.bottom_margin=Cm(2.5)
sec.left_margin=Cm(2.5);sec.right_margin=Cm(2.0)
sec.header_distance=Cm(1.5);sec.footer_distance=Cm(1.75)

def style(name,size=10.5,bold=False,align=None,first=0,before=0,after=0,line=1.25,keep=False):
    s=d.styles[name] if name in d.styles else d.styles.add_style(name,WD_STYLE_TYPE.PARAGRAPH)
    s.font.name='Times New Roman';s.font.size=Pt(size);s.font.bold=bold;s.font.color.rgb=RGBColor(0,0,0)
    s._element.get_or_add_rPr().get_or_add_rFonts().set(qn('w:eastAsia'),'宋体')
    p=s.paragraph_format;p.space_before=Pt(before);p.space_after=Pt(after);p.line_spacing=line
    p.first_line_indent=Pt(first);p.keep_with_next=keep
    if align is not None:p.alignment=align
    return s
style('Normal',10.5,first=21)
style('Title',18,True,WD_ALIGN_PARAGRAPH.CENTER,0,0,16,1.25,True)
style('Scheme H1',14,True,WD_ALIGN_PARAGRAPH.CENTER,0,5.25,5.25,1.25,True)
style('Scheme H2',10.5,True,None,21,3,2,1.25,True)
style('Scheme H3',10.5,True,None,21,2,1,1.25,True)
style('Scheme Table Caption',10.5,False,WD_ALIGN_PARAGRAPH.CENTER,0,9,4,1.25,True)
style('Scheme Figure Caption',10.5,False,WD_ALIGN_PARAGRAPH.CENTER,0,4,5,1.25,False)
style('Scheme Source',9,False,None,0,3,9,1.25,False)
style('Scheme Table',10,False,None,0,0,0,1.25,False)
style('Scheme Header',9,False,WD_ALIGN_PARAGRAPH.CENTER,0,0,0,1.0,False)
style('Scheme Footer',9,False,WD_ALIGN_PARAGRAPH.CENTER,0,0,0,1.0,False)
title_ppr=d.styles['Title']._element.get_or_add_pPr()
for border in title_ppr.findall(qn('w:pBdr')):title_ppr.remove(border)

latin=re.compile(r'([A-Za-z0-9Δδ<>=%+\-./×÷:]+)')
def addtext(p,text,bold=None):
    for part in latin.split(text):
        if not part:continue
        r=p.add_run(part)
        r.font.name='Times New Roman' if latin.fullmatch(part) else '宋体'
        r._element.get_or_add_rPr().get_or_add_rFonts().set(qn('w:eastAsia'),'宋体')
        if bold is not None:r.bold=bold
    return p
def para(text='',kind='Normal'):
    p=d.add_paragraph(style=kind);addtext(p,text);return p
def labelpara(label,text):
    p=d.add_paragraph(style='Normal');addtext(p,label,True);addtext(p,text);return p
def h1(n,name):return para(f'{n}、{name}','Scheme H1')
def h2(n,name):return para(f'（{n}）{name}','Scheme H2')
def h3(n,name):return para(f'{n}．{name}','Scheme H3')
def caption(num,name):return para(f'表{num} {name}','Scheme Table Caption')
def source(text='课程原方案及本方案整理'):
    return para(f'资料来源：{text}。','Scheme Source')
def set_border(cell):
    tcPr=cell._tc.get_or_add_tcPr();b=tcPr.first_child_found_in('w:tcBorders')
    if b is None:b=OxmlElement('w:tcBorders');tcPr.append(b)
    for edge in ('top','left','bottom','right'):
        e=OxmlElement(f'w:{edge}');e.set(qn('w:val'),'single');e.set(qn('w:sz'),'8');e.set(qn('w:color'),'000000');b.append(e)
def table(headers,rows,widths,header_row=True):
    assert len(headers)==len(widths)
    tab=d.add_table(rows=1,cols=len(headers));tab.autofit=False;tab.alignment=WD_TABLE_ALIGNMENT.CENTER
    for j,w in enumerate(widths):tab.columns[j].width=Cm(w)
    for j,h in enumerate(headers):
        c=tab.rows[0].cells[j];c.width=Cm(widths[j]);c.vertical_alignment=WD_CELL_VERTICAL_ALIGNMENT.CENTER
        p=c.paragraphs[0];p.style='Scheme Table';addtext(p,h,header_row);set_border(c)
    if header_row:
        trPr=tab.rows[0]._tr.get_or_add_trPr();rep=OxmlElement('w:tblHeader');rep.set(qn('w:val'),'true');trPr.append(rep)
    for row in rows:
        cells=tab.add_row().cells
        for j,val in enumerate(row):
            c=cells[j];c.width=Cm(widths[j]);c.vertical_alignment=WD_CELL_VERTICAL_ALIGNMENT.CENTER
            p=c.paragraphs[0];p.style='Scheme Table';addtext(p,str(val));set_border(c)
        trPr=tab.rows[-1]._tr.get_or_add_trPr();no=OxmlElement('w:cantSplit');trPr.append(no)
    for row in tab.rows:
        for c in row.cells:
            tcMar=c._tc.get_or_add_tcPr().first_child_found_in('w:tcMar')
            if tcMar is None:tcMar=OxmlElement('w:tcMar');c._tc.get_or_add_tcPr().append(tcMar)
            for edge in ('top','bottom','left','right'):
                e=OxmlElement(f'w:{edge}');e.set(qn('w:w'),'85');e.set(qn('w:type'),'dxa');tcMar.append(e)
    return tab
def compact_table(tab,font_size=9,padding=35):
    for row in tab.rows:
        for cell in row.cells:
            for paragraph in cell.paragraphs:
                for run in paragraph.runs:
                    run.font.size=Pt(font_size)
            margins=cell._tc.get_or_add_tcPr().first_child_found_in('w:tcMar')
            if margins is not None:
                for edge in margins:
                    if edge.tag in (qn('w:top'),qn('w:bottom')):
                        edge.set(qn('w:w'),str(padding))
def original_rows(index):
    return [[c.text.strip() for c in row.cells] for row in src.tables[index].rows]
def original_table(index,widths,has_header=True):
    rows=original_rows(index)
    if index==0:
        rows[0]=[rows[0][0],rows[0][1],'','']
    tab=table(rows[0],rows[1:],widths,header_row=has_header)
    if index==0:tab.cell(0,1).merge(tab.cell(0,3))
    return tab
def fig(path,num,name):
    p=d.add_paragraph();p.alignment=WD_ALIGN_PARAGRAPH.CENTER;p.paragraph_format.space_before=Pt(8);p.paragraph_format.space_after=Pt(0);p.paragraph_format.keep_with_next=True
    p.add_run().add_picture(str(path),width=Cm(14.6))
    para(f'图{num} {name}','Scheme Figure Caption')
    source('课程原方案所附平台界面截图')

# Thesis-body page furniture, adapted to the subject rather than copying the sample thesis text.
header=sec.header.paragraphs[0];header.style='Scheme Header';addtext(header,'计算机组成原理B课程增值评价实施方案')
hp=header._p.get_or_add_pPr();bd=OxmlElement('w:pBdr');bt=OxmlElement('w:bottom');bt.set(qn('w:val'),'single');bt.set(qn('w:sz'),'4');bt.set(qn('w:color'),'888888');bd.append(bt);hp.append(bd)
footer=sec.footer.paragraphs[0];footer.style='Scheme Footer'
fld=OxmlElement('w:fldSimple');fld.set(qn('w:instr'),'PAGE');footer._p.append(fld)

para('计算机组成原理B课程增值评价实施方案','Title')
para('本方案适用于计算机组成原理B课程的增值评价试行。首轮聚焦课程目标2与思政育人目标1，通过同一学生的前后测变化、独立迁移任务和过程证据判断学习进步，形成个人反馈与班级教学改进建议。评价数据首先用于诊断与改进；如需计入课程正式成绩，应以已批准的课程教学大纲及学校规定为准。')

h1('一','课程基本信息')
para('计算机组成原理B为计算机科学与技术专业必修的专业核心课程，以冯·诺依曼体系结构为主线，涵盖计算机系统概述、数据表示与运算、存储系统、指令系统、中央处理器、总线与输入输出系统。平台中的电路与模型机活动作为课堂互动学习内容组织，不据此改变课程既定学时。')
caption('1-1','课程基本信息')
original_table(0,[2.6,5.6,2.5,5.8],False);source('课程原方案，表内内容完整保留')

h1('二','课程目标与思政目标')
h2('一','课程目标')
labelpara('课程目标1：','结合计算机硬件工程应用，分析算力、算法、数据及计算机系统层次在解决复杂工程问题中的作用，说明相关基本方法。')
labelpara('课程目标2：','运用计算机组成原理与定量分析方法，推演数据表示、运算器、存储器、指令系统、中央处理器、总线及输入输出系统的工作过程和性能；在教师指导下开展资料检索、概念辨析与性能分析，并核验输出。')
labelpara('课程目标3：','基于硬件系统的基本原理和结构模型，使用框图、时序、数据流与控制流等方式，准确表达硬件系统复杂工程问题及部件之间的关系。')
labelpara('课程目标4：','解释基本部件、数据通路和输入输出方案的设计方法，比较典型技术方案，并判断影响设计目标与方案选择的主要因素。')
h2('二','思政育人目标')
labelpara('思政育人目标1：','结合国产处理器、指令集与计算机体系发展案例，理解核心硬件技术自主可控的意义，形成对国产软硬件发展的理性认识和科技自立自强的责任意识。主要由第1、4、5章教学内容支撑。')
labelpara('思政育人目标2：','通过结构建模、方案比较、定量推演与证据校验，形成系统思维、求实态度和质量责任意识；在AI辅助学习中遵守学术诚信和数据安全要求，保持独立判断。主要由第2、3、5、6、7、8章教学内容支撑。')
para('首轮增值评价只对课程目标2和思政育人目标1开展完整的前后配对测量。其他目标仍按课程原有方式评价，后续可在评价工具成熟后逐步纳入。')

h1('三','总体思路')
para('增值评价以学生自身起点为第一参照，并结合相近前测水平学生的变化解释结果。评价同时保留学习结果、独立迁移和过程参与三类证据，避免仅凭一次考试分数判断学习效果。课程目标2采用“前测—互动学习—等值后测—情境迁移—反馈”的路径；思政育人目标1采用两次主题辩论及同一评分量表，比较学生在事实依据、论证和理性表达上的变化。')
para('课程目标评价由芯游记平台组织，思政目标评价由超星学习通AI实践模块中的“思辨擂台”组织。平台自动记录和汇总提供证据，教师负责核查异常、复核评分和解释结果。AI生成的提示与分析只能辅助判断，不能单独决定分数或替代教师评价。')
caption('3-1','课程目标2测量完整流程')
original_table(1,[3.5,13.0],False);source('课程原方案，表内内容完整保留')
caption('3-2','双路径评价安排')
table(['评价对象','主要工具','核心证据','结果用途'],[
 ['课程目标2','芯游记增值评价','正式前测、等值后测、独立迁移任务、学习过程记录','个人诊断与班级讲评'],
 ['思政育人目标1','超星学习通思辨擂台','两次辩论作品、同一评分表、教师复核记录','论证能力与责任意识培养反馈'],
],[2.7,3.4,5.5,4.9]);source('课程原方案及本方案整理')

h1('四','增值评价指标体系')
h2('一','课程目标2的结果指标')
para('试行章节为“指令系统与寻址方式”。前测和后测均采用100分制的A/B等值卷，评价蓝图一致、题目情境不同。两卷按相同的知识点、认知层次和分值比例命题；独立迁移任务使用学生此前未见的综合情境，单独报告，不与前后测分数重复相加。')
caption('4-1','前后测评价蓝图')
original_table(2,[2.7,1.5,6.2,6.1]);source('课程原方案，表内内容完整保留')
para('核心结果指标包括个人阶段增值、班级平均增值、增值中位数和正向增值率；辅助结果指标为独立迁移任务成绩及分维度表现。按前测成绩分为基础巩固组（低于60分）、稳步发展组（60—79分）和高基础迁移组（80分及以上），分别观察进步。高基础组重点关注迁移与保持，不以继续涨分为唯一要求。')
caption('4-2','学习结果增值指标')
original_table(3,[4.0,6.6,5.9]);source('课程原方案，表内内容完整保留')
caption('4-3','前测基础分组指标')
original_table(4,[4.1,2.6,9.8]);source('课程原方案，表内内容完整保留')
h2('二','思政育人目标1的评价指标')
para('两次辩论使用同一评分表。题目应围绕国产处理器、指令集或相关技术发展中的真实问题，允许学生选择不同立场。评分关注事实准确、证据使用、论证质量和理性表达，不以所选立场替代评价。教师可结合辩论后的简短反思，观察学生对技术自主可控与工程责任的理解变化。')
caption('4-4','思辨擂台评分量表')
original_table(6,[3.1,1.5,11.9]);source('课程原方案，表内内容完整保留')
h2('三','过程与覆盖指标')
para('开始人数、完整完成人数、评价完成率、有效配对率和互动学习完成率用于判断评价实施质量，不直接等同于学习成效。所有统计报告同时写明分母及缺失人数。AI对话主题、实验操作和学习时长可帮助解释变化，但提问次数、聊天字数或在线时长不直接转化为课程成绩。')
caption('4-5','参与和完成指标')
original_table(5,[4.0,7.1,5.4]);source('课程原方案，表内内容完整保留')

h1('五','增值计算方法')
h2('一','有效样本与个人增值')
para('有效配对是同一学生同时具有首次正式前测成绩和首次正式后测成绩。练习、重做、教师演示账号及缺失任一正式成绩的记录不进入主分析，但应保留其参与状态并说明缺失原因。')
para('个人阶段增值 Δ = 后测成绩 − 前测成绩，单位为分。Δ大于0表示后测分数提高，等于0表示分数持平，小于0表示后测分数下降。该值只描述分数变化，是否形成稳定理解还应结合独立迁移任务与分题表现判断。')
h2('二','班级与分组指标')
para('班级平均增值为全部有效配对学生Δ的算术平均值；增值中位数为全部Δ按大小排序后的中间值；正向增值率为Δ大于0的学生数除以有效配对人数，再乘以100%。前测基础分组的平均增值和正向增值率采用相同算法，但只在对应组内计算。报告应同时给出组内人数，避免小样本比例被误读。')
para('评价完成率 = 完成前测、学习、后测和迁移全部环节的人数 ÷ 已开始正式评价人数 × 100%；有效配对率 = 有效配对人数 ÷ 应参与人数 × 100%。互动学习完成率的分母取已完成后测人数，计算时应注明此口径。')
h2('三','思政目标的配对变化')
para('思政目标增值 = 第二次辩论总分 − 第一次辩论总分，分别报告三个评分维度的变化。两次活动应保持同一评分量表和相近任务难度，教师对抽样作品进行复核；如两次题目差异明显，报告中应说明其对分数可比性的影响。评分不测量学生政治态度的“正确程度”，而聚焦可观察的证据使用、思辨和表达表现。')
h2('四','综合增值合成')
para('增值评价内部按课程目标2占70%、思政育人目标1占30%合成。两项目标均以100分制记录首次评价与再次评价成绩。个人综合增值 =（课程目标后测 − 课程目标前测）× 70% +（第二次辩论 − 第一次辩论）× 30%；同样可以先分别计算加权前测、加权后测，再求两者之差。该比例用于本方案的增值评价，不直接等同于课程总评成绩的构成。')
h2('五','解释边界')
para('对高前测学生，优先看迁移成绩与延迟保持，避免天花板效应；对分数提升但迁移较弱的学生，标记为“同类题表现改善，迁移仍待巩固”；对前后测持平或下降的学生，检查缺勤、设备、题目难度和分维度变化，不直接判定为没有学习。不同班级之间的比较须同时呈现起点分布与有效配对率。')

h1('六','评价工具与数据采集')
h2('一','芯游记平台')
para('芯游记增值评价页面组织入阶前测、互动学习、等值后测、情境迁移和个人报告。前后测记录学生标识、任务版本、首次正式提交时间、总分与分题得分；迁移任务记录四道未见过的综合题的得分及错误类型。实验与互动环节记录活动完成状态、提交和反馈版本，为教师分析进步原因提供过程证据。')
fig(IMG/'image1.png','6-1','芯游记指令系统与寻址方式增值评价页面')
para('课程AI助教应按学生、课程、任务和时间顺序留存所有学生与AI的完整问答轮次，包括学生问题、AI回答及必要的关联任务标识。学情分析在有权限的范围内汇总求助主题、常见误区及其与测验和实训表现的关系，并提供回看原始语境的入口。主题统计只作为教学诊断线索，不把提问频率当作掌握程度或成绩。')
h2('二','超星学习通思辨擂台')
para('两次辩论均保存题目、所选立场、提交时间、辩论内容、三维度评分和教师复核意见。题目可围绕国产软硬件发展的技术路径与现实约束设置，要求学生以可核查资料支持观点。AI生成的辩驳用于训练，不直接作为最终评分。')
fig(IMG/'image2.png','6-2','超星学习通思辨擂台任务界面')
h2('三','数据管理与质量核查')
para('教师在导出数据后以学号或课程内唯一标识完成配对，分析文件尽量使用去标识化编号。仅授课教师和获授权的教学管理人员查看个人明细，班级报告优先呈现汇总结果。对话和辩论材料的使用范围、保存期限及删除方式应遵循学校现行数据管理要求，并向学生说明评价用途。发布报告前核查重复提交、异常高分、缺失值、题目版本与A/B卷可比性。')

h1('七','实施流程')
caption('7-1','增值评价实施步骤')
flow_table=table(['阶段','主要工作','责任主体','形成材料'],[
 ['准备','确定评价蓝图、A/B等值卷、迁移题和辩论评分表；试运行平台与权限。','课程组、任课教师','试题版本与评分说明'],
 ['前测与首次辩论','统一说明规则，完成正式前测和第一次辩论，记录应参与与实际参与人数。','任课教师、学生','基线成绩与初次作品'],
 ['教学与过程采集','开展课堂互动、实验和AI辅助学习，保存操作记录与完整对话。','任课教师、平台','过程记录与求助主题'],
 ['后测与第二次辩论','完成等值后测和第二次辩论，教师按同一量表评分并抽样复核。','任课教师、学生','后测成绩与第二次作品'],
 ['迁移与分析','布置未见过的综合任务，计算配对增值、分组指标和迁移结果。','课程组、任课教师','个人及班级分析报告'],
 ['反馈与改进','对共性误区安排讲评和补练，记录调整内容，下一轮核验效果。','任课教师','教学改进记录'],
],[2.1,8.1,2.6,3.7]);compact_table(flow_table);source('本方案设计')
para('各阶段的具体日期由任课教师根据教学进度安排。前后测与两次辩论应尽量在相近的作答条件下进行；后测完成后再开放答案解析和迁移任务，减少练习记忆对评价的干扰。')

p8=h1('八','成绩评定示例')
para('以下为说明计算方法的虚拟数据，展示增值评价报告如何呈现。它不是正式总评成绩比例，也不构成对实际班级效果的结论。')
caption('8-1','课程目标2增值计算示例')
table(['学生','前测','后测','个人增值Δ','独立迁移','结果解释'],[
 ['甲','45','72','+27','80','基础巩固组，分数提升且迁移表现较好'],
 ['乙','83','89','+6','90','高基础迁移组，重点关注迁移与保持'],
 ['丙','66','64','-2','65','需核查分题表现并安排补练'],
],[1.4,1.5,1.5,2.5,2.2,7.4]);source('用于说明计算方法的虚拟数据')
para('三名学生均具有有效配对成绩，班级平均增值为（27 + 6 − 2）÷ 3 = 10.33分，增值中位数为6分，正向增值率为2 ÷ 3 × 100% = 66.67%。独立迁移成绩单列，用于判断后测提升是否能够迁移到新情境。')
para('思政目标示例：某学生第一次辩论的三维度分数为25、20、17分，总分62分；第二次为31、23、24分，总分78分，配对变化为+16分。教师应结合两份作品中的事实依据与回应质量解释变化，而不是仅报告总分。')
para('综合增值示例：课程目标2占70%，思政育人目标1占30%。下表沿用表8-1的课程目标成绩；甲的思政成绩沿用上例，乙、丙的思政成绩为演示计算而设定的虚拟数据。')
caption('8-2','三名学生按70%与30%合成的综合增值')
table(['学生','课程目标前测→后测','思政目标首次→再次','加权前测→后测','综合增值'],[
 ['甲','45→72（+27）','62→78（+16）','50.10→73.80','+23.70'],
 ['乙','83→89（+6）','70→80（+10）','79.10→86.30','+7.20'],
 ['丙','66→64（−2）','68→72（+4）','66.60→66.40','−0.20'],
],[1.3,4.2,4.2,4.8,2.0]);source('用于说明计算方法的虚拟数据')
para('以甲为例，综合增值 = 27 × 70% + 16 × 30% = 23.70分。三人的综合增值合计为23.70 + 7.20 − 0.20 = 30.70分，平均综合增值为30.70 ÷ 3 ≈ 10.23分；其中2人的综合增值为正，正向综合增值率为66.67%。')
para('覆盖率示例：若应参与40人，38人开始正式评价，36人取得有效前后测配对成绩，34人完成全部环节，则有效配对率为36 ÷ 40 × 100% = 90%，评价完成率为34 ÷ 38 × 100% = 89.47%。两项指标分母不同，报告时须同时列出人数。')
para('个人反馈示例：学生甲的分数提升27分，迁移任务得80分，可进一步查看其在“寻址规则应用”维度的错题是否减少，并据此安排一项新情境练习。教师班级报告则同时呈现增值均值、中位数、正向增值率、三个起点组和未完成情况。')
para('正式课程成绩仍按照课程教学大纲规定的考核项目和权重计算。上述70%与30%仅为本方案两项目标的综合增值权重。若学校批准将增值评价纳入过程性成绩，课程组应事先公布其在课程总评中的占比、评分规则、缺测处理和申诉方式，并在实施前完成教学管理审核。')

p9=h1('九','风险与对策');p9.paragraph_format.page_break_before=True
caption('9-1','主要风险及应对措施')
table(['风险','可能影响','应对措施'],[
 ['前后测不等值','分数变化混入题目难度差异','使用同一蓝图和相近认知层次命题，进行教师审题与试测，记录卷别。'],
 ['高起点或低起点效应','高分学生涨分空间不足，低分学生易出现大幅波动','分前测组报告，结合迁移与延迟保持解释，不仅凭原始Δ排序。'],
 ['缺测与样本偏差','有效配对率低，班级结果代表性下降','报告应参与、开始、完成和有效配对人数，分析缺测原因，不以补做混入首次正式成绩。'],
 ['反复练习与答案传播','后测提升可能来自记题','A/B卷使用不同情境，后测前不公开答案，设置独立迁移任务。'],
 ['辩论评分主观性','不同教师或题目造成评分不一致','统一评分锚点，抽样双人复核，记录分歧与复核结论。'],
 ['AI输出与隐私风险','错误反馈、过度依赖或对话信息泄露','教师核验关键结论，限制数据权限，按学校规定保存与删除；不以AI输出直接定分。'],
 ['评价结果被误用','以单次增值替代整体学习判断','同时呈现基础、迁移、参与与局限，优先服务诊断和教学改进。'],
],[3.1,4.2,9.2]);source('本方案设计')

d.core_properties.title='计算机组成原理B课程增值评价实施方案'
d.core_properties.subject='课程增值评价实施方案'
d.save(OUT)
print(OUT)
