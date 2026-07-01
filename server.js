/**
 * ADINPHARMA — servidor single-file
 * ----------------------------------
 * Loja de guias digitais de saude natural (ebooks), com pagamento
 * por carteira movel (M-Pesa / e-Mola) validado por comprovativo colado.
 *
 * Arquitectura: um unico ficheiro Express + Mongoose faz tudo:
 *  - liga a base de dados
 *  - define os modelos (Produto, Encomenda)
 *  - expoe a API publica (listar produtos, submeter avaliacao, validar comprovativo)
 *  - expoe a API de administracao protegida por chave (ADMIN_KEY)
 *  - serve o frontend estatico (public/)
 *
 * Para correr localmente:
 *   1. cp .env.example .env   (e preencher MONGODB_URI e ADMIN_KEY)
 *   2. npm install
 *   3. npm run seed           (cria os 2 guias iniciais)
 *   4. npm start
 *
 * Para hospedar no Vercel: ver vercel.json + api/index.js (wrapper serverless
 * que reutiliza exactamente este ficheiro).
 */

require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const path = require('path');
const crypto = require('crypto');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

// ---------------------------------------------------------------------------
// Ligacao a base de dados
// ---------------------------------------------------------------------------

const MONGODB_URI = process.env.MONGODB_URI;
const ADMIN_KEY = process.env.ADMIN_KEY || 'muda-esta-chave';

let isConnected = false;
let connectingPromise = null;

async function connectDB() {
  // mongoose.connection.readyState: 1 = ligado, 2 = a ligar
  if (mongoose.connection.readyState === 1) {
    isConnected = true;
    return;
  }
  if (!MONGODB_URI) {
    console.error('ERRO: variavel MONGODB_URI nao definida. Ver .env');
    return;
  }
  // evita ligacoes em paralelo quando varios pedidos chegam ao mesmo tempo (serverless)
  if (connectingPromise) {
    try { await connectingPromise; } catch (_) { /* tratado abaixo */ }
    return;
  }
  connectingPromise = mongoose
    .connect(MONGODB_URI, {
      dbName: process.env.MONGODB_DB || 'adinpharma',
      serverSelectionTimeoutMS: 8000,
      socketTimeoutMS: 20000,
      maxPoolSize: 10,
    })
    .then(() => {
      isConnected = true;
      console.log('[adinpharma] ligado ao MongoDB');
    })
    .catch((err) => {
      isConnected = false;
      console.error('[adinpharma] falha ao ligar ao MongoDB:', err.message);
    })
    .finally(() => {
      connectingPromise = null;
    });

  await connectingPromise;
}

mongoose.connection.on('disconnected', () => {
  isConnected = false;
});
mongoose.connection.on('error', (err) => {
  isConnected = false;
  console.error('[adinpharma] erro na ligacao MongoDB:', err.message);
});

// Em ambiente serverless (Vercel) ligamos por pedido; localmente ligamos uma vez no arranque.
// Rotas nao dependentes de BD (ex: ficheiros estaticos) nao ficam bloqueadas se a ligacao demorar.
app.use(async (req, res, next) => {
  if (req.path.startsWith('/api/')) {
    await connectDB();
  }
  next();
});

// ---------------------------------------------------------------------------
// Modelos
// ---------------------------------------------------------------------------

/**
 * Produto = um guia digital.
 * Propositadamente NAO tem um campo booleano "isEbook" exposto ao publico —
 * na API publica isto e sempre apresentado como "guia" / "solucao" pelo
 * texto de topico, nunca como "consulta medica" ou "diagnostico".
 */
const ProdutoSchema = new mongoose.Schema(
  {
    slug: { type: String, required: true, unique: true, trim: true },
    topico: { type: String, required: true }, // ex: "impotencia", "emagrecimento"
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
    conteudoMarkdown: { type: String, required: true }, // conteudo do guia (o "ebook")
    disclaimer: {
      type: String,
      default:
        'Este guia tem fins exclusivamente informativos e educacionais sobre habitos de vida e cuidados naturais. Nao substitui uma consulta medica, nao constitui diagnostico e os resultados podem variar de pessoa para pessoa — nem sempre funciona para todos. Se os sintomas persistirem, agravarem ou lhe causarem preocupacao, procure um profissional de saude qualificado.',
    },
    activo: { type: Boolean, default: true },
    criadoEm: { type: Date, default: Date.now },
  },
  { versionKey: false }
);

const Produto = mongoose.models.Produto || mongoose.model('Produto', ProdutoSchema);

/**
 * Encomenda = tentativa de compra de um Produto.
 * Guarda a "avaliacao" (respostas do questionario) para poder personalizar
 * a introducao do guia entregue, e guarda o texto do comprovativo para
 * deteccao de reutilizacao.
 */
const EncomendaSchema = new mongoose.Schema(
  {
    produtoSlug: { type: String, required: true },
    precoEsperadoMT: { type: Number, required: true },
    numeroEsperado: { type: String, required: true },

    avaliacao: {
      idade: Number,
      respostas: [{ perguntaId: String, resposta: mongoose.Schema.Types.Mixed }],
      notaLivre: String,
    },

    comprovativoTexto: { type: String, required: true },
    comprovativoHash: { type: String, required: true, index: true },
    operadora: { type: String, enum: ['mpesa', 'emola', 'desconhecida'], default: 'desconhecida' },
    valorDetectadoMT: Number,
    numeroDetectado: String,
    referenciaDetectada: String,

    estado: {
      type: String,
      enum: ['pendente', 'aprovada', 'rejeitada_valor', 'rejeitada_numero', 'rejeitada_duplicada', 'rejeitada_formato'],
      default: 'pendente',
    },
    motivoRejeicao: String,

    criadoEm: { type: Date, default: Date.now },
  },
  { versionKey: false }
);

const Encomenda = mongoose.models.Encomenda || mongoose.model('Encomenda', EncomendaSchema);

// ---------------------------------------------------------------------------
// Configuracao de recebimento (numero da carteira movel da ADINPHARMA)
// ---------------------------------------------------------------------------

const NUMERO_RECEBIMENTO = process.env.NUMERO_RECEBIMENTO || '840777366';

// ---------------------------------------------------------------------------
// Logica de leitura / validacao de comprovativos colados
// ---------------------------------------------------------------------------
//
// As mensagens de confirmacao da M-Pesa e da e-Mola em Mocambique seguem
// formatos relativamente previsiveis. Isto NAO chama nenhuma API externa —
// le o texto que o comprador cola e tenta extrair: valor, numero de destino
// e uma referencia unica da transaccao (para deteccao de duplicados).
//
// Exemplos reais de formato (aproximado, cada operadora varia com o tempo):
//   M-Pesa: "Confirmado. CJ7X8Y9Z1A confirmado o pagamento de 192.00MT
//            de [Nome] para ADINPHARMA em 01/07/2026 as 14:32. Novo saldo..."
//   e-Mola: "Transferencia de 299,00MT para 840777366 concluida com sucesso.
//            ID da transaccao: 9988776655. Saldo actual..."
//
// Como os formatos mudam, a extraccao e propositadamente tolerante:
// procura o primeiro valor monetario, o numero de 9 digitos mais proximo
// do padrao mocambicano, e um codigo alfanumerico como referencia.

function detectarOperadora(texto) {
  const t = texto.toLowerCase();
  if (t.includes('m-pesa') || t.includes('mpesa') || t.includes('vodacom')) return 'mpesa';
  if (t.includes('e-mola') || t.includes('emola') || t.includes('movitel')) return 'emola';
  return 'desconhecida';
}

function extrairValorMT(texto) {
  // Procura padroes tipo "192.00MT", "192,00 MT", "299MT", "192.00 Mt"
  const regex = /(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?)\s*mt/i;
  const match = texto.match(regex);
  if (!match) return null;
  const bruto = match[1].replace(/\./g, '').replace(',', '.');
  const valor = parseFloat(bruto);
  return isNaN(valor) ? null : Math.round(valor);
}

function extrairNumero(texto) {
  // Numeros mocambicanos: 9 digitos, tipicamente comecando por 8
  const regex = /\b(8[2-7]\d{7})\b/;
  const match = texto.match(regex);
  return match ? match[1] : null;
}

function extrairReferencia(texto) {
  // Referencias tipicas: codigo alfanumerico de 8-12 caracteres (M-Pesa)
  // ou sequencia numerica longa apos "ID" / "referencia" / "transaccao"
  const padroes = [
    /\b([A-Z0-9]{9,12})\b\s*confirm/i,
    /(?:id|referencia|transac[cç][aã]o)[:\s]*([A-Z0-9]{6,15})/i,
    /\b([A-Z]{2}\d{7,9}[A-Z0-9]?)\b/,
  ];
  for (const p of padroes) {
    const m = texto.match(p);
    if (m) return m[1].toUpperCase();
  }
  return null;
}

function normalizarParaHash(texto) {
  // Remove espacos/pontuacao variavel para que pequenas diferencas de copia
  // (espacos extra, quebras de linha) nao escapem a deteccao de duplicados.
  return texto.replace(/\s+/g, ' ').trim().toLowerCase();
}

function calcularHashComprovativo(texto, referencia) {
  // Se conseguimos extrair uma referencia clara, o hash baseia-se nela
  // (mais fiavel). Caso contrario, cai para hash do texto inteiro normalizado.
  const base = referencia ? `ref:${referencia}` : `texto:${normalizarParaHash(texto)}`;
  return crypto.createHash('sha256').update(base).digest('hex');
}

/**
 * Valida um comprovativo colado contra o preco e numero esperados.
 * Devolve { ok, estado, motivo, detalhes } — nunca lanca excepcao por
 * texto malformado, apenas classifica como 'rejeitada_formato'.
 */
async function validarComprovativo({ texto, precoEsperadoMT, numeroEsperado }) {
  if (!texto || texto.trim().length < 10) {
    return {
      ok: false,
      estado: 'rejeitada_formato',
      motivo: 'O texto colado parece incompleto. Cole a mensagem de confirmacao completa recebida por SMS.',
    };
  }

  const operadora = detectarOperadora(texto);
  const valorDetectadoMT = extrairValorMT(texto);
  const numeroDetectado = extrairNumero(texto);
  const referenciaDetectada = extrairReferencia(texto);
  const comprovativoHash = calcularHashComprovativo(texto, referenciaDetectada);

  if (valorDetectadoMT === null) {
    return {
      ok: false,
      estado: 'rejeitada_formato',
      motivo: 'Nao foi possivel identificar o valor pago na mensagem. Confirme que colou a mensagem de confirmacao original, sem alteracoes.',
      detalhes: { operadora, valorDetectadoMT, numeroDetectado, referenciaDetectada, comprovativoHash },
    };
  }

  // Duplicado?
  const existente = await Encomenda.findOne({ comprovativoHash, estado: 'aprovada' });
  if (existente) {
    return {
      ok: false,
      estado: 'rejeitada_duplicada',
      motivo: 'Este comprovativo ja foi utilizado anteriormente para liberar um guia. Cada comprovativo so pode ser usado uma vez.',
      detalhes: { operadora, valorDetectadoMT, numeroDetectado, referenciaDetectada, comprovativoHash },
    };
  }

  // Valor certo? (tolerancia zero — tem de bater certo com o preco do produto)
  if (valorDetectadoMT !== precoEsperadoMT) {
    return {
      ok: false,
      estado: 'rejeitada_valor',
      motivo: `O valor identificado (${valorDetectadoMT}MT) nao corresponde ao preco deste guia (${precoEsperadoMT}MT).`,
      detalhes: { operadora, valorDetectadoMT, numeroDetectado, referenciaDetectada, comprovativoHash },
    };
  }

  // Numero certo? (se conseguimos detectar um numero na mensagem, tem de ser o nosso)
  if (numeroDetectado && numeroDetectado !== numeroEsperado) {
    return {
      ok: false,
      estado: 'rejeitada_numero',
      motivo: `A mensagem parece referir-se a um numero diferente do numero oficial da ADINPHARMA (${numeroEsperado}).`,
      detalhes: { operadora, valorDetectadoMT, numeroDetectado, referenciaDetectada, comprovativoHash },
    };
  }

  return {
    ok: true,
    estado: 'aprovada',
    motivo: null,
    detalhes: { operadora, valorDetectadoMT, numeroDetectado, referenciaDetectada, comprovativoHash },
  };
}

// ---------------------------------------------------------------------------
// Middleware de administracao (chave simples via header)
// ---------------------------------------------------------------------------

function exigirAdmin(req, res, next) {
  const chave = req.headers['x-admin-key'] || req.query.chave;
  if (!chave || chave !== ADMIN_KEY) {
    return res.status(401).json({ erro: 'Chave de administracao invalida ou em falta.' });
  }
  next();
}

// ---------------------------------------------------------------------------
// Utilidades de resposta
// ---------------------------------------------------------------------------

function produtoPublico(p) {
  // Nunca devolvemos conteudoMarkdown na listagem publica (so na entrega apos aprovacao)
  return {
    slug: p.slug,
    topico: p.topico,
    titulo: p.titulo,
    subtitulo: p.subtitulo,
    descricaoCurta: p.descricaoCurta,
    descricaoLonga: p.descricaoLonga,
    precoMT: p.precoMT,
    corTema: p.corTema,
    icone: p.icone,
    perguntasAvaliacao: p.perguntasAvaliacao,
  };
}

// ---------------------------------------------------------------------------
// Rotas publicas
// ---------------------------------------------------------------------------

const router = express.Router();

router.get('/api/saude', (req, res) => {
  res.json({ ok: true, ligadoAoBanco: isConnected, numeroRecebimento: NUMERO_RECEBIMENTO });
});

// Bloqueia as rotas de API com uma mensagem clara se a BD nao estiver disponivel,
// em vez de deixar o mongoose ficar preso em timeout.
router.use((req, res, next) => {
  if (req.path === '/api/saude') return next();
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({ erro: 'Servico temporariamente indisponivel. Tente novamente em instantes.' });
  }
  next();
});

// Lista todos os guias activos
router.get('/api/produtos', async (req, res) => {
  try {
    const produtos = await Produto.find({ activo: true }).sort({ criadoEm: 1 });
    res.json(produtos.map(produtoPublico));
  } catch (err) {
    res.status(500).json({ erro: 'Nao foi possivel carregar os guias de momento.' });
  }
});

// Detalhe de um guia (para a pagina de avaliacao + pagamento)
router.get('/api/produtos/:slug', async (req, res) => {
  try {
    const p = await Produto.findOne({ slug: req.params.slug, activo: true });
    if (!p) return res.status(404).json({ erro: 'Guia nao encontrado.' });
    res.json(produtoPublico(p));
  } catch (err) {
    res.status(500).json({ erro: 'Erro ao carregar o guia.' });
  }
});

/**
 * Submete a avaliacao (respostas do questionario) + o texto do comprovativo
 * colado, numa unica chamada. Se aprovado, devolve directamente o conteudo
 * do guia (conteudoMarkdown) pronto a mostrar/descarregar.
 */
router.post('/api/encomendas', async (req, res) => {
  try {
    const { produtoSlug, avaliacao, comprovativoTexto } = req.body || {};

    if (!produtoSlug || !comprovativoTexto) {
      return res.status(400).json({ erro: 'Pedido incompleto.' });
    }

    const produto = await Produto.findOne({ slug: produtoSlug, activo: true });
    if (!produto) return res.status(404).json({ erro: 'Guia nao encontrado.' });

    const resultado = await validarComprovativo({
      texto: comprovativoTexto,
      precoEsperadoMT: produto.precoMT,
      numeroEsperado: NUMERO_RECEBIMENTO,
    });

    const encomenda = await Encomenda.create({
      produtoSlug: produto.slug,
      precoEsperadoMT: produto.precoMT,
      numeroEsperado: NUMERO_RECEBIMENTO,
      avaliacao: avaliacao || {},
      comprovativoTexto,
      comprovativoHash: resultado.detalhes?.comprovativoHash || calcularHashComprovativo(comprovativoTexto, null),
      operadora: resultado.detalhes?.operadora || 'desconhecida',
      valorDetectadoMT: resultado.detalhes?.valorDetectadoMT,
      numeroDetectado: resultado.detalhes?.numeroDetectado,
      referenciaDetectada: resultado.detalhes?.referenciaDetectada,
      estado: resultado.estado,
      motivoRejeicao: resultado.motivo || undefined,
    });

    if (!resultado.ok) {
      return res.status(402).json({
        aprovado: false,
        estado: resultado.estado,
        motivo: resultado.motivo,
        encomendaId: encomenda._id,
      });
    }

    return res.json({
      aprovado: true,
      encomendaId: encomenda._id,
      guia: {
        titulo: produto.titulo,
        subtitulo: produto.subtitulo,
        conteudoMarkdown: produto.conteudoMarkdown,
        disclaimer: produto.disclaimer,
      },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Ocorreu um erro ao processar o pagamento. Tente novamente.' });
  }
});

// Reobter um guia ja aprovado anteriormente (caso o utilizador feche a pagina)
router.get('/api/encomendas/:id', async (req, res) => {
  try {
    const enc = await Encomenda.findById(req.params.id);
    if (!enc) return res.status(404).json({ erro: 'Encomenda nao encontrada.' });
    if (enc.estado !== 'aprovada') {
      return res.status(402).json({ aprovado: false, estado: enc.estado, motivo: enc.motivoRejeicao });
    }
    const produto = await Produto.findOne({ slug: enc.produtoSlug });
    if (!produto) return res.status(404).json({ erro: 'Guia associado ja nao existe.' });
    res.json({
      aprovado: true,
      encomendaId: enc._id,
      guia: {
        titulo: produto.titulo,
        subtitulo: produto.subtitulo,
        conteudoMarkdown: produto.conteudoMarkdown,
        disclaimer: produto.disclaimer,
      },
    });
  } catch (err) {
    res.status(500).json({ erro: 'Erro ao recuperar a encomenda.' });
  }
});

// ---------------------------------------------------------------------------
// Rotas de administracao (protegidas por X-Admin-Key)
// ---------------------------------------------------------------------------

router.post('/api/admin/login', (req, res) => {
  const { chave } = req.body || {};
  if (chave && chave === ADMIN_KEY) return res.json({ ok: true });
  res.status(401).json({ ok: false, erro: 'Chave incorrecta.' });
});

router.get('/api/admin/produtos', exigirAdmin, async (req, res) => {
  const produtos = await Produto.find().sort({ criadoEm: 1 });
  res.json(produtos);
});

router.post('/api/admin/produtos', exigirAdmin, async (req, res) => {
  try {
    const novo = await Produto.create(req.body);
    res.status(201).json(novo);
  } catch (err) {
    res.status(400).json({ erro: 'Nao foi possivel criar o guia: ' + err.message });
  }
});

router.put('/api/admin/produtos/:slug', exigirAdmin, async (req, res) => {
  try {
    const actualizado = await Produto.findOneAndUpdate({ slug: req.params.slug }, req.body, { new: true });
    if (!actualizado) return res.status(404).json({ erro: 'Guia nao encontrado.' });
    res.json(actualizado);
  } catch (err) {
    res.status(400).json({ erro: 'Nao foi possivel actualizar: ' + err.message });
  }
});

router.delete('/api/admin/produtos/:slug', exigirAdmin, async (req, res) => {
  const removido = await Produto.findOneAndUpdate({ slug: req.params.slug }, { activo: false }, { new: true });
  if (!removido) return res.status(404).json({ erro: 'Guia nao encontrado.' });
  res.json({ ok: true });
});

router.get('/api/admin/encomendas', exigirAdmin, async (req, res) => {
  const encomendas = await Encomenda.find().sort({ criadoEm: -1 }).limit(200);
  res.json(encomendas);
});

router.get('/api/admin/estatisticas', exigirAdmin, async (req, res) => {
  const [totalAprovadas, totalRejeitadas, totalProdutos] = await Promise.all([
    Encomenda.countDocuments({ estado: 'aprovada' }),
    Encomenda.countDocuments({ estado: { $ne: 'aprovada' } }),
    Produto.countDocuments({ activo: true }),
  ]);
  const aprovadas = await Encomenda.find({ estado: 'aprovada' });
  const receitaMT = aprovadas.reduce((soma, e) => soma + (e.precoEsperadoMT || 0), 0);
  res.json({ totalAprovadas, totalRejeitadas, totalProdutos, receitaMT });
});

app.use(router);

// ---------------------------------------------------------------------------
// Ficheiros estaticos (frontend)
// ---------------------------------------------------------------------------

app.use(express.static(path.join(__dirname, 'public')));

app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ erro: 'Rota nao encontrada.' });
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ---------------------------------------------------------------------------
// Arranque (apenas quando corrido directamente — nao no Vercel serverless)
// ---------------------------------------------------------------------------

const PORT = process.env.PORT || 3000;

if (require.main === module) {
  connectDB().then(() => {
    app.listen(PORT, () => {
      console.log(`[adinpharma] servidor a correr em http://localhost:${PORT}`);
    });
  });
}

module.exports = app;
module.exports.validarComprovativo = validarComprovativo;
module.exports.extrairValorMT = extrairValorMT;
module.exports.extrairNumero = extrairNumero;