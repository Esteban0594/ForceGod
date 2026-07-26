import { randomStrategy, generateRandomStrategies, getTemplateKeys } from './templates.js';

/**
 * StrategyGenerator: crea variantes de estrategias.
 * Combina templates con parámetros aleatorios o adaptativos.
 */
export class StrategyGenerator {
  constructor() {
    this.templates = getTemplateKeys();
  }

  /**
   * Genera N estrategias aleatorias de todos los templates.
   */
  generate(n = 100) {
    const strategies = [];
    const perTemplate = Math.max(1, Math.floor(n / this.templates.length));
    for (const template of this.templates) {
      strategies.push(...generateRandomStrategies(template, perTemplate));
    }
    return strategies.slice(0, n);
  }

  /**
   * Genera estrategias desde un conjunto de parámetros dados (para GA).
   */
  generateFromParams(templateKey, paramsList) {
    return paramsList.map(params => ({ template: templateKey, name: `${templateKey} variant`, params }));
  }

  /**
   * Mutación genética: perturba un porcentaje de parámetros.
   */
  mutate(strategy, mutationRate = 0.2, templateParams) {
    const params = { ...strategy.params };
    const keys = Object.keys(templateParams);
    for (const key of keys) {
      if (Math.random() < mutationRate) {
        const spec = templateParams[key];
        if (spec.type === 'int') {
          params[key] = Math.max(spec.min, Math.min(spec.max, params[key] + Math.floor(Math.random() * 3) - 1));
        } else {
          params[key] = Math.max(spec.min, Math.min(spec.max, params[key] + (Math.random() - 0.5) * 0.2));
        }
      }
    }
    return { ...strategy, params };
  }

  /**
   * Cruza genética: combina parámetros de dos padres.
   */
  crossover(parentA, parentB, templateParams) {
    const params = {};
    for (const [key, spec] of Object.entries(templateParams)) {
      params[key] = Math.random() < 0.5 ? parentA.params[key] : parentB.params[key];
    }
    return { template: parentA.template, name: parentA.name, params };
  }
}

export const strategyGenerator = new StrategyGenerator();
