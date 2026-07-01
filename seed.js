/**
 * ADINPHARMA — script de seed
 * ----------------------------
 * Cria (ou actualiza) os dois guias iniciais na base de dados:
 *   1. Recuperar a Firmeza Depois dos 40  — 192MT
 *   2. O Caminho Sustentavel para Perder Peso — 299MT
 *
 * Uso: npm run seed
 *
 * E seguro correr multiplas vezes — usa upsert por slug, por isso nao
 * cria duplicados se ja existirem.
 */

require('dotenv').config();
const mongoose = require('mongoose');
const fs = require('fs');
const path = require('path');

async function seed() {
  const MONGODB_URI = process.env.MONGODB_URI;
  if (!MONGODB_URI) {
    console.error('ERRO: defina MONGODB_URI no ficheiro .env antes de correr o seed.');
    process.exit(1);
  }

  await mongoose.connect(MONGODB_URI, { dbName: process.env.MONGODB_DB || 'adinpharma' });
  console.log('[seed] ligado ao MongoDB');

  // Reutiliza exactamente o mesmo schema do server.js para nao haver divergencia
  const ProdutoSchema = new mongoose.Schema(
    {
      slug: { type: String, required: true, unique: true, trim: true },
      topico: { type: String, required: true },
      titulo: { type: String, required: true },
      subtitulo: { type: String, required: true },
      descricaoCurta: { type: String, required: true },
      descricaoLonga: { type: String, required: true },
      precoMT: { type: Number, required: true },
      corTema: { type: String, default: '#2D6A4F' },
      icone: { type: String, default: 'leaf' },
      perguntasAvaliacao: [
        {
          id: String,
          pergunta: String,
          tipo: { type: String, enum: ['idade', 'unica', 'multipla', 'texto'], default: 'unica' },
          opcoes: [String],
        },
      ],
      conteudoMarkdown: { type: String, required: true },
      disclaimer: { type: String },
      activo: { type: Boolean, default: true },
      criadoEm: { type: Date, default: Date.now },
    },
    { versionKey: false }
  );

  const Produto = mongoose.models.Produto || mongoose.model('Produto', ProdutoSchema);

  const conteudoImpotencia = fs.readFileSync(path.join(__dirname, 'data', 'guia-impotencia.md'), 'utf-8');
  const conteudoEmagrecimento = fs.readFileSync(path.join(__dirname, 'data', 'guia-emagrecimento.md'), 'utf-8');

  const produtos = [
    {
      slug: 'firmeza-depois-dos-40',
      topico: 'impotencia',
      titulo: 'Recuperar a Firmeza Depois dos 40',
      subtitulo: 'Guia natural de cuidados para a saude sexual masculina',
      descricaoCurta:
        'Entenda porque a firmeza muda depois dos 40 e siga um caminho natural, passo a passo, para apoiar a sua funcao sexual.',
      descricaoLonga:
        'Ereccoes menos firmes ou menos consistentes depois dos 40 anos tem, na maioria dos casos, causas fisiologicas claras: circulacao, hormonas, sono e stress. Este guia explica essas causas em linguagem simples e reune um plano pratico de 30 dias com alimentacao, exercicios especificos e habitos de sono para apoiar a sua funcao sexual de forma natural.',
      precoMT: 192,
      corTema: '#2D6A4F',
      icone: 'leaf',
      perguntasAvaliacao: [
        { id: 'idade', pergunta: 'Qual e a sua idade?', tipo: 'idade' },
        {
          id: 'frequencia',
          pergunta: 'Com que frequencia nota dificuldade em manter a firmeza?',
          tipo: 'unica',
          opcoes: ['Raramente', 'Algumas vezes por mes', 'Quase sempre', 'Sempre'],
        },
        {
          id: 'inicio',
          pergunta: 'Isto comecou de forma gradual ou subita?',
          tipo: 'unica',
          opcoes: ['Gradual, ao longo de meses ou anos', 'Subita, de forma recente'],
        },
        {
          id: 'factores',
          pergunta: 'Algum destes se aplica a si actualmente?',
          tipo: 'multipla',
          opcoes: ['Durmo mal ou pouco', 'Sinto-me frequentemente stressado', 'Tenho excesso de peso', 'Fumo ou bebo alcool com regularidade', 'Nenhum destes'],
        },
        {
          id: 'notas',
          pergunta: 'Quer descrever com mais detalhe o que tem sentido? (opcional)',
          tipo: 'texto',
        },
      ],
      conteudoMarkdown: conteudoImpotencia,
    },
    {
      slug: 'caminho-sustentavel-emagrecimento',
      topico: 'emagrecimento',
      titulo: 'O Caminho Sustentavel para Perder Peso',
      subtitulo: 'Guia natural de cuidados para gestao de peso',
      descricaoCurta:
        'Chega de dietas que nao duram. Entenda o que realmente controla o seu peso e siga um plano natural e sustentavel.',
      descricaoLonga:
        'Se ja tentou varias dietas sem resultados duradouros, o problema raramente e falta de forca de vontade — e frequentemente metabolismo, sono, stress e habitos alimentares que se reforcam uns aos outros. Este guia explica esses mecanismos em linguagem simples e reune um plano pratico de 30 dias com alimentacao, exercicio e gestao do stress para uma perda de peso sustentavel.',
      precoMT: 299,
      corTema: '#2D6A4F',
      icone: 'sprout',
      perguntasAvaliacao: [
        { id: 'idade', pergunta: 'Qual e a sua idade?', tipo: 'idade' },
        {
          id: 'objectivo',
          pergunta: 'Qual e o seu principal objectivo?',
          tipo: 'unica',
          opcoes: ['Perder peso', 'Manter o peso perdido', 'Ganhar mais energia e disposicao', 'Melhorar habitos alimentares em geral'],
        },
        {
          id: 'tentativas',
          pergunta: 'Ja tentou perder peso antes sem sucesso duradouro?',
          tipo: 'unica',
          opcoes: ['Sim, varias vezes', 'Sim, uma ou duas vezes', 'Nao, e a primeira tentativa'],
        },
        {
          id: 'factores',
          pergunta: 'Algum destes se aplica a si actualmente?',
          tipo: 'multipla',
          opcoes: ['Durmo mal ou pouco', 'Sinto-me frequentemente stressado', 'Como fora de horas por ansiedade ou tedio', 'Tenho pouco tempo para exercicio', 'Nenhum destes'],
        },
        {
          id: 'notas',
          pergunta: 'Quer partilhar mais detalhes sobre a sua situacao? (opcional)',
          tipo: 'texto',
        },
      ],
      conteudoMarkdown: conteudoEmagrecimento,
    },
  ];

  for (const p of produtos) {
    const resultado = await Produto.findOneAndUpdate(
      { slug: p.slug },
      { $set: p },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    console.log(`[seed] guia pronto: ${resultado.titulo} (${resultado.precoMT}MT)`);
  }

  console.log('[seed] concluido com sucesso.');
  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error('[seed] falhou:', err);
  process.exit(1);
});