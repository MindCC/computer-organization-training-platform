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
OUT=BASE/'output'/'计算机组成原理B课程增值评价实施方案_分组计分及公式伪代码版.docx'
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
style('Scheme Code',8,False,None,0,0,0,1.0,False)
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
def codeblock(lines):
    for line in lines:
        p=para(line,'Scheme Code')
        p.paragraph_format.left_indent=Cm(0.5)
        p.paragraph_format.keep_together=True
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
para('试行章节为“指令系统与寻址方式”。前测和后测均采用100分制的A/B等值卷，评价蓝图一致、题目情境不同。两卷按相同的知识点、认知层次和分值比例命题。表4-1中的“新情境迁移20%”是前后测的内容维度比例；独立迁移任务另设未见过的综合情境，记录原始成绩，并按表4-3A的比例计入课程目标评价分。')
caption('4-1','前后测评价蓝图')
original_table(2,[2.7,1.5,6.2,6.1]);source('课程原方案，表内内容完整保留')
para('核心结果指标包括个人阶段增值、班级平均增值、增值中位数和正向增值率；独立迁移任务成绩同时用于综合评价和结果解释。按前测成绩分为基础巩固组（低于60分）、稳步发展组（60—79分）和高基础迁移组（80分及以上），分别观察进步。高基础组重点关注迁移表现，不以继续涨分为唯一要求；保持情况待设置延迟测试后另行报告，首轮不计入分数。')
caption('4-2','学习结果增值指标')
original_table(3,[4.0,6.6,5.9]);source('课程原方案，表内内容完整保留')
caption('4-3','前测基础分组指标')
original_table(4,[4.1,2.6,9.8]);source('课程原方案，表内内容完整保留')
para('前测分组依据首次正式前测成绩确定。不同起点学生的课程目标评价重点有所区别，因此本方案对阶段增值折算分与独立迁移任务成绩设置分组比例；课程目标与思政目标在综合评价中的70%与30%比例对所有学生保持一致。')
caption('4-3A','各前测基础分组的课程目标内部计分比例')
table(['前测基础分组','阶段增值折算分','独立迁移任务成绩','评价重点'],[
 ['基础巩固组（低于60分）','70%','30%','关注规则理解与计算能力的进步'],
 ['稳步发展组（60—79分）','60%','40%','兼顾阶段增值与新情境应用'],
 ['高基础迁移组（80分及以上）','40%','60%','重点观察迁移表现，避免只凭涨分幅度评价'],
],[4.0,3.0,3.4,6.1]);source('本方案新增的分组计分规则')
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
para('有效前后测配对是同一学生同时具有首次正式前测成绩和首次正式后测成绩。班级阶段增值统计使用全部有效配对学生；综合增值评价分还要求该学生具有独立迁移任务成绩和两次思政评分。练习、重做、教师演示账号及缺失任一必需成绩的记录不进入对应主分析，但应保留其参与状态并说明缺失原因。0分是有效成绩，不能按缺失处理。')
para('个人阶段增值 Δ = 后测成绩 − 前测成绩，单位为分。Δ大于0表示后测分数提高，等于0表示分数持平，小于0表示后测分数下降。该值只描述分数变化，是否形成稳定理解还应结合独立迁移任务与分题表现判断。')
h2('二','班级与分组指标')
para('班级平均增值为全部有效配对学生Δ的算术平均值；增值中位数为全部Δ按大小排序后的中间值；正向增值率为Δ大于0的学生数除以有效配对人数，再乘以100%。前测基础分组的平均增值和正向增值率采用相同算法，但只在对应组内计算。报告应同时给出组内人数，避免小样本比例被误读。')
para('评价完成率 = 完成前测、学习、后测和迁移全部环节的人数 ÷ 已开始正式评价人数 × 100%；有效配对率 = 有效配对人数 ÷ 应参与人数 × 100%。互动学习完成率的分母取已完成后测人数，计算时应注明此口径。')
h2('三','思政目标的配对变化')
para('思政目标增值 = 第二次辩论总分 − 第一次辩论总分，分别报告三个评分维度的变化。两次活动应保持同一评分量表和相近任务难度，教师对抽样作品进行复核；如两次题目差异明显，报告中应说明其对分数可比性的影响。评分不测量学生政治态度的“正确程度”，而聚焦可观察的证据使用、思辨和表达表现。')
h2('四','综合增值合成')
para('课程目标原始增值ΔC = 后测成绩 − 前测成绩；思政目标原始增值ΔI = 第二次辩论总分 − 第一次辩论总分。两项原始增值均保留正负号，用于反馈和班级统计。对于具有全部必需成绩的学生，分别取该评价群体中课程目标和思政目标的最高正向增值作为各自满增值；个人折算分 = max(0，个人原始增值) ÷ 对应最高正向增值 × 100。若某项目标没有正向增值，该项目标的折算分统一记0分。')
para('课程目标评价分 = 课程目标增值折算分 × 所在前测组的增值权重 + 独立迁移任务成绩 × 所在前测组的迁移权重，具体比例见表4-3A。综合评价原始分 = 课程目标评价分 × 70% + 思政目标增值折算分 × 30%。再以全体有效综合评价学生中最高的综合评价原始分作为100分，计算个人最终综合增值评价分 = 个人综合评价原始分 ÷ 最高综合评价原始分 × 100；若最高原始分为0，最终分均记0分。所有中间值保留精度，展示结果时保留两位小数。')
para('分组权重只用于课程目标内部的评价侧重；表4-1中的20%是前后测内容维度比例，不能代替独立迁移任务的计分权重。最高分折算是同一评价群体内的相对分数，不宜直接比较不同班级或不同轮次。该评价分不直接等同于课程总评成绩。')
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
 ['乙','83','89','+6','90','高基础迁移组，迁移表现较好'],
 ['丙','66','64','-2','65','需核查分题表现并安排补练'],
],[1.4,1.5,1.5,2.5,2.2,7.4]);source('用于说明计算方法的虚拟数据')
para('三名学生均具有有效配对成绩，班级平均增值为（27 + 6 − 2）÷ 3 = 10.33分，增值中位数为6分，正向增值率为2 ÷ 3 × 100% = 66.67%。独立迁移成绩既保留原始分数用于诊断，也按前测分组比例参与课程目标评价分的计算。')
para('思政目标示例：某学生第一次辩论的三维度分数为25、20、17分，总分62分；第二次为31、23、24分，总分78分，配对变化为+16分。教师应结合两份作品中的事实依据与回应质量解释变化，而不是仅报告总分。')
para('综合增值评价示例：课程目标占70%，思政目标占30%；课程目标内部的阶段增值与独立迁移按前测分组采用不同权重。下表沿用表8-1的课程目标及迁移成绩；甲的思政成绩沿用上例，乙、丙的两次思政成绩分别假设为70→80分、68→72分，均为演示计算的虚拟数据。')
caption('8-2','三名学生按前测分组计算的综合增值评价分')
score_table=table(['学生及分组','课程增值折算','迁移分','思政增值折算','课程目标评价分','综合原始分→最终分'],[
 ['甲·基础巩固组','100.00','80','100.00','94.00','95.80→100.00'],
 ['乙·高基础迁移组','22.22','90','62.50','62.89','62.77→65.52'],
 ['丙·稳步发展组','0.00（原始−2）','65','25.00','26.00','25.70→26.83'],
],[3.0,2.6,1.5,2.6,3.0,3.8]);compact_table(score_table,9,50);source('用于说明计算方法的虚拟数据')
para('甲的课程目标评价分 =（27 ÷ 27 × 100）× 70% + 80 × 30% = 94.00分；综合原始分 = 94.00 × 70% +（16 ÷ 16 × 100）× 30% = 95.80分，为本例最高分，最终折算为100.00分。')
para('乙的课程目标评价分 =（6 ÷ 27 × 100）× 40% + 90 × 60% ≈ 62.89分；综合原始分 = 未舍入的课程目标评价分 × 70% +（10 ÷ 16 × 100）× 30% ≈ 62.77分；最终分 = 62.7722… ÷ 95.80 × 100 ≈ 65.52分。')
para('丙的课程原始增值为−2分，计分时课程增值折算分记0分；课程目标评价分 = 0 × 60% + 65 × 40% = 26.00分；综合原始分 = 26.00 × 70% +（4 ÷ 16 × 100）× 30% = 25.70分；最终分 = 25.70 ÷ 95.80 × 100 ≈ 26.83分。')
para('覆盖率示例：若应参与40人，38人开始正式评价，36人取得有效前后测配对成绩，34人完成全部环节，则有效配对率为36 ÷ 40 × 100% = 90%，评价完成率为34 ÷ 38 × 100% = 89.47%。两项指标分母不同，报告时须同时列出人数。')
para('个人反馈示例：学生甲的分数提升27分，迁移任务得80分，可进一步查看其在“寻址规则应用”维度的错题是否减少，并据此安排一项新情境练习。教师班级报告则同时呈现增值均值、中位数、正向增值率、三个起点组和未完成情况。')
para('前测分组用于确定课程目标内部计分比例，并用于分层分析：甲关注基础规则掌握，乙结合90分的迁移成绩判断高起点学习成效，丙结合分题结果分析后测下降原因。三人各属一个组，不能据此推断组别整体效果。正式课程成绩仍按照课程教学大纲计算；本方案的70%与30%及分组比例属于增值评价内部权重。若纳入课程总评，仍须事先公布总评占比、缺测处理和申诉方式，并完成教学管理审核。')

p9=h1('九','风险与对策')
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

appendix=para('附录A 增值评价计算公式与伪代码','Scheme H1')
appendix.paragraph_format.page_break_before=True
para('本附录说明课程目标2与思政育人目标1的增值评价计算口径。前后测内容维度中的“新情境迁移20%”属于试题蓝图，不作为独立迁移任务的计分比例；后者按前测基础分组采用表4-3A中的权重。')
h2('一','输入数据与有效样本')
para('以学生课程内唯一标识关联记录。P为首次正式前测分数，Q为首次正式后测分数，T为独立迁移任务分数，I1和I2分别为第一次、第二次辩论总分，均采用0—100分制。辩论总分按原评分量表的三个维度相加。0分是有效成绩，缺失值不得按0分代入。课程阶段增值统计要求P和Q同时有效；综合增值评价分还要求T、I1、I2同时有效。')
h2('二','个人计算公式')
labelpara('前测分组：','P＜60分为基础巩固组，60≤P＜80分为稳步发展组，P≥80分为高基础迁移组。分组只依据首次正式前测成绩，不因后测结果调整。')
labelpara('原始增值：','课程目标原始增值ΔC = Q − P；思政目标原始增值ΔI = I2 − I1。负值保留在原始记录和班级统计中。')
labelpara('最高正向增值：','在具有P、Q、T、I1、I2全部成绩的学生中，分别计算MC = max(0，所有ΔC的最大值)，MI = max(0，所有ΔI的最大值)。')
labelpara('增值折算分：','若MC＞0，课程增值折算分NC = max(0，ΔC) ÷ MC × 100，否则NC = 0；若MI＞0，思政增值折算分NI = max(0，ΔI) ÷ MI × 100，否则NI = 0。负增值只在这一计分项折算为0，原始值不删除。')
labelpara('课程目标评价分：','基础巩固组C = NC × 70% + T × 30%；稳步发展组C = NC × 60% + T × 40%；高基础迁移组C = NC × 40% + T × 60%。')
labelpara('综合评价原始分：','R = C × 70% + NI × 30%。其中课程目标占70%，思政育人目标占30%，两项外层比例对所有前测组一致。')
labelpara('最终满增值折算：','MR = max(0，所有有效综合评价学生R的最大值)。若MR＞0，最终综合增值评价分F = R ÷ MR × 100；否则F = 0。先用未舍入的中间值计算，展示时保留两位小数。')
h2('三','班级与分组统计公式')
para('班级平均增值 = 所有有效前后测配对学生ΔC的总和 ÷ 有效配对人数；增值中位数 = 全部有效配对学生ΔC排序后的中位数；正向增值率 = ΔC＞0的人数 ÷ 有效配对人数 × 100%。三个前测组分别使用组内有效配对学生计算人数、平均增值、正向增值率，并报告有迁移成绩学生的迁移均分。各项统计应同时标注实际分母；某组无人时记为“无有效样本”。')
para('评价完成率 = 完成前测、互动学习、后测与迁移全部环节的人数 ÷ 开始正式评价人数 × 100%；有效配对率 = 具有首次正式前后测成绩人数 ÷ 应参与人数 × 100%；互动学习完成率 = 已完成后测且完成互动学习人数 ÷ 已完成后测人数 × 100%。分母为0时，该比例记为“不适用”，不得记为0%。迁移达成率需事先公布达成阈值；本方案尚未设置该阈值，因此不计算该指标。')
h2('四','计算伪代码')
para('以下伪代码中的NULL表示缺失成绩；首次正式成绩与练习、重做成绩应在数据导出时区分。')
codeblock([
 '输入：students、应参与人数 required_count',
 '每人字段：pre、post、transfer、idea_first、idea_second、',
 '          started、interaction_done',
 '函数 百分比(a, b)：',
 '    若 b == 0：返回“不适用”',
 '    返回 a / b × 100',
 '函数 前测分组(pre)：',
 '    若 pre < 60：返回“基础巩固组”',
 '    若 pre < 80：返回“稳步发展组”',
 '    返回“高基础迁移组”',
 '函数 组内权重(group)：',
 '    基础巩固组 → (增值0.70，迁移0.30)',
 '    稳步发展组 → (增值0.60，迁移0.40)',
 '    高基础迁移组 → (增值0.40，迁移0.60)',
 'course_pairs = []；composite_students = []',
 '对每名学生 s：',
 '    若 pre != NULL 且 post != NULL：',
 '        s.group = 前测分组(pre)',
 '        s.course_gain = post - pre',
 '        course_pairs 加入 s',
 '        若 transfer、idea_first、idea_second 均非NULL：',
 '            s.ideology_gain = idea_second - idea_first',
 '            composite_students 加入 s',
 'MC = max([0] + composite_students的course_gain列表)',
 'MI = max([0] + composite_students的ideology_gain列表)',
 '对 composite_students 中每名学生 s：',
 '    若 MC > 0：NC = max(0，s.course_gain) / MC × 100',
 '    否则：NC = 0',
 '    若 MI > 0：NI = max(0，s.ideology_gain) / MI × 100',
 '    否则：NI = 0',
 '    (wg, wt) = 组内权重(s.group)',
 '    s.course_score = NC × wg + s.transfer × wt',
 '    s.raw_score = s.course_score × 0.70 + NI × 0.30',
 'MR = max([0] + composite_students的raw_score列表)',
 '对 composite_students 中每名学生 s：',
 '    若 MR > 0：s.final_score = s.raw_score / MR × 100',
 '    否则：s.final_score = 0',
 '班级平均增值 = 有配对则取course_gain均值，否则不适用',
 '班级增值中位数 = 有配对则取course_gain中位数，否则不适用',
 '班级正向增值率 = 百分比(course_gain>0人数，配对人数)',
 '对三个前测组分别筛选 course_pairs：',
 '    报告人数、平均增值、正向增值率、迁移均分',
 '开始人数 = started为真的人数',
 '全部完成人数 = pre、post、transfer均非NULL且',
 '               interaction_done为真的人数',
 '评价完成率 = 百分比(全部完成人数，开始人数)',
 '有效配对率 = 百分比(course_pairs人数，required_count)',
 '后测人数 = post非NULL的人数',
 '互动学习完成率 = 百分比(post非NULL且interaction_done',
 '                     为真的人数，后测人数)',
 '最后仅对展示的评分与百分比保留两位小数',
])
para('示例校验：甲、乙、丙的课程目标评价分分别为94.00、约62.89、26.00分；综合评价原始分分别为95.80、约62.77、25.70分；以95.80分为最高值折算后，最终分分别为100.00、65.52、26.83分。本例三个前测组各只有一人，不能据此推断组别整体效果。')

d.core_properties.title='计算机组成原理B课程增值评价实施方案'
d.core_properties.subject='课程增值评价实施方案'
d.save(OUT)
print(OUT)
