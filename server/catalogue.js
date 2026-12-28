/* ------------------------------------------------------------------
   Shenyang City University — international programme catalogue
   Reference: https://www.shenyangcu.edu.cn (schools and majors as
   published by the university). Tuition figures are indicative
   planning rates for 2027/28 and are not an offer.
------------------------------------------------------------------- */

export const SCHOOLS = [
  {
    id: 'intelligent-engineering',
    name: {
      en: 'School of Intelligent Engineering',
      zh: '智能与工程学院',
      ru: 'Школа интеллектуальной инженерии',
      fr: 'École d’ingénierie intelligente',
    },
  },
  {
    id: 'life-health',
    name: {
      en: 'School of Life and Health Management',
      zh: '生命与健康管理学院',
      ru: 'Школа управления жизнеобеспечением и здоровьем',
      fr: 'École de gestion de la vie et de la santé',
    },
  },
  {
    id: 'culture-communication',
    name: {
      en: 'School of Culture and Communication',
      zh: '文化与传播学院',
      ru: 'Школа культуры и коммуникаций',
      fr: 'École de culture et de communication',
    },
  },
  {
    id: 'film-art',
    name: {
      en: 'School of Film, Television and Art',
      zh: '影视与艺术学院',
      ru: 'Школа кино, телевидения и искусства',
      fr: 'École du cinéma, de la télévision et des arts',
    },
  },
  {
    id: 'business',
    name: {
      en: 'Business School',
      zh: '商学院',
      ru: 'Школа бизнеса',
      fr: 'École de commerce',
    },
  },
  {
    id: 'general-education',
    name: {
      en: 'School of General Education',
      zh: '通识教育学院',
      ru: 'Школа общего образования',
      fr: 'École d’enseignement général',
    },
  },
]

const P = (id, code, schoolId, years, tuition, name, summary, extra = {}) => ({
  id,
  code,
  schoolId,
  level: 'BACHELOR',
  years,
  tuition,
  language: extra.language || 'EN',
  intakes: extra.intakes || ['2027-09'],
  seats: extra.seats || 30,
  ielts: extra.ielts || 6,
  chineseTaught: Boolean(extra.chineseTaught),
  name,
  summary,
})

export const PROGRAMMES = [
  P(
    'cs', 'SYCU-B-CS', 'intelligent-engineering', 4, 26000,
    {
      en: 'Computer Science and Technology',
      zh: '计算机科学与技术',
      ru: 'Информатика и вычислительная техника',
      fr: 'Informatique et technologie',
    },
    {
      en: 'Software engineering, databases, networks and applied AI, with a full-year industry placement.',
      zh: '覆盖软件工程、数据库、计算机网络与应用人工智能，含一整年企业实习。',
      ru: 'Программная инженерия, базы данных, сети и прикладной ИИ; годовая стажировка в отрасли.',
      fr: 'Génie logiciel, bases de données, réseaux et IA appliquée, avec une année de stage en entreprise.',
    },
    { seats: 40, ielts: 6 },
  ),
  P(
    'ai', 'SYCU-B-AI', 'intelligent-engineering', 4, 26500,
    {
      en: 'Artificial Intelligence',
      zh: '人工智能',
      ru: 'Искусственный интеллект',
      fr: 'Intelligence artificielle',
    },
    {
      en: 'Machine learning, computer vision and intelligent systems built on the university robotics centre.',
      zh: '机器学习、计算机视觉与智能系统，依托校内机器人工程中心开展实践。',
      ru: 'Машинное обучение, компьютерное зрение и интеллектуальные системы на базе робототехнического центра.',
      fr: 'Apprentissage automatique, vision par ordinateur et systèmes intelligents au sein du centre de robotique.',
    },
    { seats: 30 },
  ),
  P(
    'data-science', 'SYCU-B-DS', 'intelligent-engineering', 4, 26500,
    {
      en: 'Data Science and Big Data Technology',
      zh: '数据科学与大数据技术',
      ru: 'Наука о данных и технологии больших данных',
      fr: 'Science des données et mégadonnées',
    },
    {
      en: 'Statistical modelling, data engineering and visual analytics for city and industry datasets.',
      zh: '面向城市与行业数据的统计建模、数据工程与可视化分析。',
      ru: 'Статистическое моделирование, инженерия данных и визуальная аналитика для городских и отраслевых данных.',
      fr: 'Modélisation statistique, ingénierie des données et analyse visuelle pour les données urbaines et industrielles.',
    },
    { seats: 30 },
  ),
  P(
    'vr', 'SYCU-B-VR', 'intelligent-engineering', 4, 27500,
    {
      en: 'Virtual Reality Technology',
      zh: '虚拟现实技术',
      ru: 'Технологии виртуальной реальности',
      fr: 'Technologies de réalité virtuelle',
    },
    {
      en: 'Immersive media production, 3D engines and interaction design in a dedicated XR studio.',
      zh: '沉浸式媒体制作、三维引擎与交互设计，配备专属扩展现实工作室。',
      ru: 'Производство иммерсивных медиа, 3D-движки и проектирование взаимодействия в студии XR.',
      fr: 'Production de médias immersifs, moteurs 3D et design d’interaction en studio XR dédié.',
    },
    { seats: 20 },
  ),
  P(
    'robotics', 'SYCU-B-ROB', 'intelligent-engineering', 4, 26500,
    {
      en: 'Robotics Engineering',
      zh: '机器人工程',
      ru: 'Робототехника',
      fr: 'Ingénierie robotique',
    },
    {
      en: 'Robot mechanics, control systems and embedded development, with the humanoid football robot team.',
      zh: '机器人机械、控制系统与嵌入式开发，可加入人形足球机器人团队。',
      ru: 'Механика роботов, системы управления и встраиваемая разработка; участие в команде гуманоидных роботов.',
      fr: 'Mécanique robotique, systèmes de commande et développement embarqué, avec l’équipe de robots footballeurs.',
    },
    { seats: 25 },
  ),
  P(
    'intelligent-science', 'SYCU-B-IS', 'intelligent-engineering', 4, 26000,
    {
      en: 'Intelligent Science and Technology',
      zh: '智能科学与技术',
      ru: 'Интеллектуальные науки и технологии',
      fr: 'Sciences et technologies intelligentes',
    },
    {
      en: 'Cognitive computing, sensor fusion and intelligent hardware for applied engineering roles.',
      zh: '认知计算、多传感器融合与智能硬件，面向应用型工程岗位。',
      ru: 'Когнитивные вычисления, сенсорная интеграция и интеллектуальное оборудование для прикладной инженерии.',
      fr: 'Informatique cognitive, fusion de capteurs et matériel intelligent pour l’ingénierie appliquée.',
    },
    { seats: 25 },
  ),
  P(
    'civil', 'SYCU-B-CE', 'intelligent-engineering', 4, 25000,
    {
      en: 'Civil Engineering',
      zh: '土木工程',
      ru: 'Строительная инженерия',
      fr: 'Génie civil',
    },
    {
      en: 'Structural design, construction management and BIM, taught with the Green Island BIM centre.',
      zh: '结构设计、施工管理与建筑信息模型，依托绿岛BIM工程中心教学。',
      ru: 'Проектирование конструкций, управление строительством и BIM в центре BIM Green Island.',
      fr: 'Conception structurelle, gestion de chantier et BIM, enseignés au centre BIM Green Island.',
    },
    { seats: 25, ielts: 5.5 },
  ),
  P(
    'architecture', 'SYCU-B-ARCH', 'intelligent-engineering', 5, 28000,
    {
      en: 'Architecture',
      zh: '建筑学',
      ru: 'Архитектура',
      fr: 'Architecture',
    },
    {
      en: 'Five-year studio-based architectural design with a professional practice year and portfolio review.',
      zh: '五年制工作室式建筑设计教学，含专业实践年与作品集评审。',
      ru: 'Пятилетнее студийное проектирование с годом профессиональной практики и просмотром портфолио.',
      fr: 'Cinq ans de conception architecturale en atelier, avec une année de pratique professionnelle et un portfolio.',
    },
    { seats: 20, ielts: 6 },
  ),
  P(
    'building-energy', 'SYCU-B-BEE', 'intelligent-engineering', 4, 25000,
    {
      en: 'Building Environment and Energy Engineering',
      zh: '建筑环境与能源应用工程',
      ru: 'Инженерия строительной среды и энергетики',
      fr: 'Environnement bâti et ingénierie énergétique',
    },
    {
      en: 'HVAC systems, green building performance and building energy modelling.',
      zh: '暖通空调系统、绿色建筑性能与建筑能耗建模。',
      ru: 'Системы ОВиК, энергоэффективность зданий и моделирование энергопотребления.',
      fr: 'Systèmes CVC, performance des bâtiments verts et modélisation énergétique.',
    },
    { seats: 25, ielts: 5.5 },
  ),
  P(
    'engineering-cost', 'SYCU-B-EC', 'intelligent-engineering', 4, 24500,
    {
      en: 'Engineering Cost Management',
      zh: '工程造价',
      ru: 'Управление стоимостью строительства',
      fr: 'Gestion des coûts de construction',
    },
    {
      en: 'Cost planning, contract administration and digital quantity surveying for construction projects.',
      zh: '工程造价规划、合同管理与数字化计量，服务建筑工程项目。',
      ru: 'Планирование затрат, управление контрактами и цифровой обмер для строительных проектов.',
      fr: 'Planification des coûts, gestion contractuelle et métré numérique pour les projets de construction.',
    },
    { seats: 30, ielts: 5.5 },
  ),
  P(
    'environmental-design', 'SYCU-B-ED', 'intelligent-engineering', 4, 25500,
    {
      en: 'Environmental Design',
      zh: '环境设计',
      ru: 'Дизайн среды',
      fr: 'Design d’environnement',
    },
    {
      en: 'Interior, landscape and exhibition design with studio critique and live client projects.',
      zh: '室内、景观与展陈设计，含工作室评图与真实客户项目。',
      ru: 'Дизайн интерьеров, ландшафта и экспозиций; студийные просмотры и реальные проекты заказчиков.',
      fr: 'Design d’intérieur, de paysage et d’exposition, avec critiques en atelier et projets clients réels.',
    },
    { seats: 20 },
  ),
  P(
    'intelligent-medical', 'SYCU-B-IME', 'life-health', 4, 27500,
    {
      en: 'Intelligent Medical Engineering',
      zh: '智能医学工程',
      ru: 'Интеллектуальная медицинская инженерия',
      fr: 'Ingénierie médicale intelligente',
    },
    {
      en: 'Medical devices, health data and clinical information systems for hospital engineering teams.',
      zh: '医疗器械、健康数据与临床信息系统，面向医院工程技术岗位。',
      ru: 'Медицинские приборы, данные о здоровье и клинические информационные системы.',
      fr: 'Dispositifs médicaux, données de santé et systèmes d’information clinique.',
    },
    { seats: 20 },
  ),
  P(
    'medical-lab', 'SYCU-B-MLT', 'life-health', 4, 27000,
    {
      en: 'Medical Laboratory Technology',
      zh: '医学检验技术',
      ru: 'Медицинская лабораторная диагностика',
      fr: 'Technologie de laboratoire médical',
    },
    {
      en: 'Clinical biochemistry, microbiology and laboratory quality systems with hospital placement.',
      zh: '临床生化、微生物学与实验室质量体系，含医院实习。',
      ru: 'Клиническая биохимия, микробиология и системы качества лаборатории с практикой в больнице.',
      fr: 'Biochimie clinique, microbiologie et systèmes qualité de laboratoire, avec stage hospitalier.',
    },
    { seats: 25, ielts: 6 },
  ),
  P(
    'medical-imaging', 'SYCU-B-MIT', 'life-health', 4, 27500,
    {
      en: 'Medical Imaging Technology',
      zh: '医学影像技术',
      ru: 'Медицинская визуализация',
      fr: 'Technologie d’imagerie médicale',
    },
    {
      en: 'Radiography, CT and MRI principles, image processing and radiation safety practice.',
      zh: '放射摄影、CT与磁共振原理、图像处理及辐射安全实务。',
      ru: 'Рентгенография, принципы КТ и МРТ, обработка изображений и радиационная безопасность.',
      fr: 'Radiographie, principes du scanner et de l’IRM, traitement d’image et radioprotection.',
    },
    { seats: 20, ielts: 6 },
  ),
  P(
    'health-service', 'SYCU-B-HSM', 'life-health', 4, 24500,
    {
      en: 'Health Service and Management',
      zh: '健康服务与管理',
      ru: 'Управление здравоохранением',
      fr: 'Gestion des services de santé',
    },
    {
      en: 'Health operations, insurance and patient services for hospitals, clinics and wellbeing providers.',
      zh: '医疗服务运营、保险与患者服务，面向医院、诊所与健康服务机构。',
      ru: 'Операции здравоохранения, страхование и обслуживание пациентов для больниц и клиник.',
      fr: 'Opérations de santé, assurance et services aux patients pour hôpitaux et cliniques.',
    },
    { seats: 25, ielts: 5.5 },
  ),
  P(
    'applied-psychology', 'SYCU-B-AP', 'life-health', 4, 24000,
    {
      en: 'Applied Psychology',
      zh: '应用心理学',
      ru: 'Прикладная психология',
      fr: 'Psychologie appliquée',
    },
    {
      en: 'Counselling, organisational psychology and research methods with supervised practice.',
      zh: '心理咨询、组织心理学与研究方法，含督导实践。',
      ru: 'Консультирование, организационная психология и методы исследований с супервизией.',
      fr: 'Counseling, psychologie du travail et méthodes de recherche avec pratique supervisée.',
    },
    { seats: 25 },
  ),
  P(
    'biotechnology', 'SYCU-B-BT', 'life-health', 4, 25000,
    {
      en: 'Biotechnology',
      zh: '生物技术',
      ru: 'Биотехнология',
      fr: 'Biotechnologie',
    },
    {
      en: 'Molecular biology, fermentation and bioprocessing in the university life-science laboratories.',
      zh: '分子生物学、发酵与生物工艺，在生命科学实验室开展。',
      ru: 'Молекулярная биология, ферментация и биопроцессы в лабораториях наук о жизни.',
      fr: 'Biologie moléculaire, fermentation et bioprocédés dans les laboratoires des sciences du vivant.',
    },
    { seats: 20 },
  ),
  P(
    'chinese', 'SYCU-B-CLL', 'culture-communication', 4, 22000,
    {
      en: 'Chinese Language and Literature',
      zh: '汉语言文学',
      ru: 'Китайский язык и литература',
      fr: 'Langue et littérature chinoises',
    },
    {
      en: 'Chinese literature, linguistics and writing, taught in Chinese for advanced learners.',
      zh: '中国文学、语言学与写作，面向高水平汉语学习者中文授课。',
      ru: 'Китайская литература, языкознание и письмо; обучение на китайском для продвинутых студентов.',
      fr: 'Littérature, linguistique et écriture chinoises, enseignées en chinois pour apprenants avancés.',
    },
    { chineseTaught: true, seats: 20, language: 'ZH' },
  ),
  P(
    'chinese-international', 'SYCU-B-CIE', 'culture-communication', 4, 22500,
    {
      en: 'Chinese International Education',
      zh: '汉语国际教育',
      ru: 'Преподавание китайского языка как иностранного',
      fr: 'Enseignement du chinois à l’international',
    },
    {
      en: 'Chinese linguistics, second-language teaching methods and cross-cultural communication.',
      zh: '汉语语言学、第二语言教学法与跨文化交际。',
      ru: 'Китайское языкознание, методика преподавания и межкультурная коммуникация.',
      fr: 'Linguistique chinoise, didactique des langues et communication interculturelle.',
    },
    { seats: 25, ielts: 5.5 },
  ),
  P(
    'journalism', 'SYCU-B-JR', 'culture-communication', 4, 23500,
    {
      en: 'Journalism',
      zh: '新闻学',
      ru: 'Журналистика',
      fr: 'Journalisme',
    },
    {
      en: 'Reporting, data journalism and multimedia newsroom practice with the Green Island Media Group.',
      zh: '新闻采写、数据新闻与融合媒体实训，依托绿岛传媒集团。',
      ru: 'Репортаж, журналистика данных и мультимедийная редакция в Green Island Media Group.',
      fr: 'Reportage, journalisme de données et rédaction multimédia avec Green Island Media Group.',
    },
    { seats: 20 },
  ),
  P(
    'accounting', 'SYCU-B-ACC', 'business', 4, 26000,
    {
      en: 'Accounting',
      zh: '会计学',
      ru: 'Бухгалтерский учёт',
      fr: 'Comptabilité',
    },
    {
      en: 'Financial accounting, audit and Chinese tax practice, aligned to ACCA foundation papers.',
      zh: '财务会计、审计与中国税制实务，对接ACCA基础阶段课程。',
      ru: 'Финансовый учёт, аудит и китайское налогообложение; соответствие базовым модулям ACCA.',
      fr: 'Comptabilité financière, audit et fiscalité chinoise, alignés sur les modules ACCA.',
    },
    { seats: 40 },
  ),
  P(
    'finance', 'SYCU-B-FIN', 'business', 4, 26000,
    {
      en: 'Finance',
      zh: '金融学',
      ru: 'Финансы',
      fr: 'Finance',
    },
    {
      en: 'Corporate finance, investment analysis and financial technology with market simulation.',
      zh: '公司金融、投资分析与金融科技，含市场模拟实训。',
      ru: 'Корпоративные финансы, инвестиционный анализ и финтех с рыночной симуляцией.',
      fr: 'Finance d’entreprise, analyse d’investissement et fintech avec simulation de marché.',
    },
    { seats: 35 },
  ),
  P(
    'international-trade', 'SYCU-B-IET', 'business', 4, 24000,
    {
      en: 'International Economics and Trade',
      zh: '国际经济与贸易',
      ru: 'Международная экономика и торговля',
      fr: 'Économie et commerce internationaux',
    },
    {
      en: 'Cross-border trade, logistics and e-commerce operations across Northeast Asia.',
      zh: '跨境贸易、国际物流与电子商务运营，聚焦东北亚市场。',
      ru: 'Трансграничная торговля, логистика и электронная коммерция в Северо-Восточной Азии.',
      fr: 'Commerce transfrontalier, logistique et e-commerce en Asie du Nord-Est.',
    },
    { seats: 40, ielts: 5.5 },
  ),
  P(
    'business-admin', 'SYCU-B-BA', 'business', 4, 24500,
    {
      en: 'Business Administration',
      zh: '工商管理',
      ru: 'Деловое администрирование',
      fr: 'Administration des affaires',
    },
    {
      en: 'Strategy, operations and digital management with a capstone consulting project.',
      zh: '战略、运营与数字化管理，含毕业咨询项目。',
      ru: 'Стратегия, операционная деятельность и цифровое управление с итоговым консалтинговым проектом.',
      fr: 'Stratégie, opérations et management numérique avec un projet de conseil final.',
    },
    { seats: 40, ielts: 5.5 },
  ),
  P(
    'tourism', 'SYCU-B-TOU', 'business', 4, 23000,
    {
      en: 'Tourism Management',
      zh: '旅游管理',
      ru: 'Управление туризмом',
      fr: 'Gestion du tourisme',
    },
    {
      en: 'Destination management, hospitality operations and event design, with Green Island Hotel practice.',
      zh: '目的地管理、酒店运营与活动策划，含绿岛酒店实践。',
      ru: 'Управление дестинациями, гостиничные операции и организация мероприятий, практика в Green Island Hotel.',
      fr: 'Gestion de destination, opérations hôtelières et événementiel, avec pratique au Green Island Hotel.',
    },
    { seats: 30, ielts: 5.5 },
  ),
  P(
    'hotel', 'SYCU-B-HOT', 'business', 4, 23500,
    {
      en: 'Hotel Management',
      zh: '酒店管理',
      ru: 'Гостиничный менеджмент',
      fr: 'Gestion hôtelière',
    },
    {
      en: 'Hotel operations, revenue management and service leadership taught with industry partners.',
      zh: '酒店运营、收益管理与服务领导力，联合行业伙伴授课。',
      ru: 'Гостиничные операции, управление доходами и лидерство в сервисе с отраслевыми партнёрами.',
      fr: 'Opérations hôtelières, revenue management et leadership de service avec des partenaires du secteur.',
    },
    { seats: 30, ielts: 5.5 },
  ),
  P(
    'visual-communication', 'SYCU-B-VCD', 'film-art', 4, 26000,
    {
      en: 'Visual Communication Design',
      zh: '视觉传达设计',
      ru: 'Дизайн визуальных коммуникаций',
      fr: 'Design de communication visuelle',
    },
    {
      en: 'Brand systems, typography and digital publishing with a portfolio graduation show.',
      zh: '品牌系统、字体与数字出版，毕业举办作品集展览。',
      ru: 'Бренд-системы, типографика и цифровые издания; выпускная выставка портфолио.',
      fr: 'Systèmes de marque, typographie et édition numérique, avec exposition de portfolio.',
    },
    { seats: 20 },
  ),
  P(
    'film-production', 'SYCU-B-FP', 'film-art', 4, 28500,
    {
      en: 'Film Production',
      zh: '电影制作',
      ru: 'Кинопроизводство',
      fr: 'Production cinématographique',
    },
    {
      en: 'Directing, cinematography and post-production on commercial and documentary projects.',
      zh: '导演、摄影与后期制作，完成商业与纪录片项目。',
      ru: 'Режиссура, операторское мастерство и постпродакшн в коммерческих и документальных проектах.',
      fr: 'Réalisation, image et postproduction sur des projets commerciaux et documentaires.',
    },
    { seats: 15 },
  ),
  P(
    'broadcasting', 'SYCU-B-BH', 'film-art', 4, 26500,
    {
      en: 'Broadcasting and Hosting Art',
      zh: '播音与主持艺术',
      ru: 'Телевещание и мастерство ведущего',
      fr: 'Radiodiffusion et art de la présentation',
    },
    {
      en: 'Voice, live presentation and studio production for broadcast and online platforms.',
      zh: '发声训练、现场主持与演播室制作，面向广播电视与网络平台。',
      ru: 'Голос, живая презентация и студийное производство для ТВ и онлайн-платформ.',
      fr: 'Voix, présentation en direct et production studio pour les plateformes TV et en ligne.',
    },
    { seats: 15, chineseTaught: true, language: 'ZH' },
  ),
  P(
    'sports', 'SYCU-B-SPT', 'general-education', 4, 23000,
    {
      en: 'Social Sports Guidance and Management',
      zh: '社会体育指导与管理',
      ru: 'Организация и управление массовым спортом',
      fr: 'Encadrement et gestion du sport pour tous',
    },
    {
      en: 'Coaching science, sports events and community programme management.',
      zh: '运动训练科学、体育赛事与社区体育项目管理。',
      ru: 'Тренерская наука, спортивные события и управление общественными программами.',
      fr: 'Sciences de l’entraînement, événements sportifs et gestion de programmes communautaires.',
    },
    { seats: 25, ielts: 5.5 },
  ),
]

export const INTAKES = ['2027-09', '2027-03']

export const programmeById = (id) => PROGRAMMES.find((item) => item.id === id)
export const schoolById = (id) => SCHOOLS.find((item) => item.id === id)
