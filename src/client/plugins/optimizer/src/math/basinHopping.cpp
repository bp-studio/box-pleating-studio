
#include "basinHopping.h"
#include "global/interrupt.h"
#include "scale.h"

#include <emscripten.h>
#include <iostream>

/**
 * Class used to store the lowest energy structure.
 */
class Storage {
  public:
	Storage(OptimizeResult &minres): _minres(minres) {}

	bool update(OptimizeResult &minres) {
		if(minres.success && (minres.fun < _minres.fun || !_minres.success)) {
			add(minres);
			return true;
		}
		return false;
	}

	OptimizeResult &get_lowest() {
		return _minres;
	}

  private:
	void add(OptimizeResult &minres) {
		_minres = minres;
	}

	OptimizeResult _minres;
};

/**
 * Swapping of branches of the tree.
 *
 * For a node with at least two branches containing flaps,
 * two of the branches are picked and their flaps are swapped as groups,
 * i.e. each group is translated so that its centroid goes to that of the other group,
 * keeping the arrangements within the branches.
 * This keeps the layout consistent with the tree structure,
 * unlike swapping two arbitrary flaps (which mostly produces nonsense,
 * and was clearly less effective in our experiments).
 */
class BranchSwapper {
  public:
	/** `max_flaps`: only consider the nodes with at most this many flaps below (0 for unlimited). */
	BranchSwapper(const Hierarchy *hierarchy, const int max_flaps) {
		const Tree *tree = hierarchy->tree;
		if(!tree) return;
		const auto &flaps = hierarchy->flaps;
		const int size = tree->size();

		// The branches of each node, as lists of flap indices
		vector<vector<int>> below(size); // flaps below each node
		for(int k = 0; k < (int)flaps.size(); k++) {
			int node = tree->index_of(flaps[k].id);
			if(node < 0) return; // Inconsistent; disable
			while(node >= 0) {
				below[node].push_back(k);
				node = tree->parent(node);
			}
		}
		vector<vector<int>> children(size);
		for(int node = 0; node < size; node++) {
			const int p = tree->parent(node);
			if(p >= 0 && !below[node].empty()) children[p].push_back(node);
		}
		for(int node = 0; node < size; node++) {
			if(children[node].size() < 2) continue;
			if(max_flaps > 0 && (int)below[node].size() > max_flaps) continue;
			vector<vector<int>> groups;
			for(const int c: children[node]) groups.push_back(below[c]);
			candidates.push_back(std::move(groups));
		}
	}

	bool empty() const { return candidates.empty(); }

	void swap_random(vector<double> &x) const {
		const auto &groups = candidates[rand() % candidates.size()];
		const int count = (int)groups.size();
		const int a = rand() % count;
		int b = rand() % (count - 1);
		if(b >= a) b++;
		double ax, ay, bx, by;
		centroid(x, groups[a], ax, ay);
		centroid(x, groups[b], bx, by);
		translate(x, groups[a], bx - ax, by - ay);
		translate(x, groups[b], ax - bx, ay - by);
	}

  private:
	vector<vector<vector<int>>> candidates;

	static void centroid(const vector<double> &x, const vector<int> &group, double &cx, double &cy) {
		cx = cy = 0;
		for(const int k: group) {
			cx += x[k * 2];
			cy += x[k * 2 + 1];
		}
		cx /= group.size();
		cy /= group.size();
	}

	static void translate(vector<double> &x, const vector<int> &group, const double dx, const double dy) {
		for(const int k: group) {
			x[k * 2] += dx;
			x[k * 2 + 1] += dy;
		}
	}
};

/**
 * Add a random displacement of maximum size `stepsize` to each coordinate
 * (except for the last one).
 *
 * Calling this updates `x` in-place.
 */
class RandomDisplacement {
  public:
	RandomDisplacement(const double stepsize = 0.5): stepsize(stepsize) {}

	void displace(vector<double> &x) const {
		// We strategically leave the last one untouched.
		for(int i = 0; i < Shared::last; i++) {
			x[i] += random01() * 2 * stepsize - stepsize;
		}
	}

	void increase(const double factor) {
		stepsize /= factor;
	}

	void decrease(const double factor) {
		stepsize *= factor;
	}

  private:
	double stepsize;
};

/**
 * The perturbation of each step: swapping branches, jiggling, or alternating randomly between the two.
 *
 * Jiggling alone (as in SciPy) turns out to be nearly useless here,
 * as the local solver almost always brings the layout back to the same local optimum.
 */
class Perturbation {
  public:
	Perturbation(RandomDisplacement *jiggle, const BranchSwapper *branches, const bool mixed)
		: jiggle(jiggle), branches(branches), mixed(mixed) {}

	void perturb(vector<double> &x) const {
		const bool swap = mixed ? rand() % 2 : true;
		if(swap && !branches->empty()) branches->swap_random(x);
		else jiggle->displace(x);
	}

  private:
	RandomDisplacement *jiggle;
	const BranchSwapper *branches;
	const bool mixed;
};

/**
 * Class to implement adaptive stepsize.
 *
 * This class wraps the step taking class and modifies the stepsize to
 * ensure the true acceptance rate is as close as possible to the target.
 */
class AdaptiveStepSize {
  public:
	AdaptiveStepSize(RandomDisplacement *takeStep, const Perturbation *perturbation, const AdaptiveStepSizeParam params)
		: takeStep(takeStep), perturbation(perturbation), params(params) {}

	vector<double> take_step(vector<double> x) { // copy here
		nstep++;
		nstep_tot++;
		if(nstep % params.interval == 0) adjust_step_size();
		perturbation->perturb(x);
		return x;
	}

	/** Called by basin-hopping to report the result of the step. */
	void report(const bool accept) {
		if(accept) naccept++;
	}

  private:
	RandomDisplacement *takeStep;
	const Perturbation *perturbation;
	AdaptiveStepSizeParam params;
	int nstep{0};
	int nstep_tot{0};
	int naccept{0};

	void adjust_step_size() {
		auto accept_rate = (double)naccept / nstep;
		if(accept_rate > params.accept_rate) {
			// We're accepting too many steps. This generally means we're
			// trapped in a basin. Take bigger steps.
			takeStep->increase(params.factor);
		} else {
			// We're not accepting enough steps. Take smaller steps.
			takeStep->decrease(params.factor);
		}
	}
};

/**
 * Metropolis acceptance criterion, with the energy being the sheet size (in grid units).
 *
 * The original version (as in SciPy) measured the energy by `fun = -1 / size` instead,
 * in which a temperature such as 0.01 accepts practically every step,
 * as the differences of `fun` are of the order 1e-4.
 */
class Metropolis {
  public:
	/** The temperature `T` is in grid units; 0 means accepting improvements only. */
	Metropolis(const double T): T(T) {}

	/**
	 * Assuming the local search underlying res_new was successful:
	 * If new energy is lower than old, it will always be accepted.
	 * If new is higher than old, there is a chance it will be accepted,
	 * less likely for larger differences.
	 */
	bool accept_reject(const OptimizeResult &res_new, const OptimizeResult &res_old) const {
		const double delta = 1 / res_old.fun - 1 / res_new.fun; // size_new - size_old
		const double prod = T > 0 ? -delta / T : (delta > 0 ? -INFINITY : 0);
		auto w = exp(min(0.0, prod));
		auto rand = random01();
		return w >= rand && (res_new.success || !res_old.success);
	}

  private:
	double T;
};

/**
 * This class implements the core of the basin-hopping algorithm.
 */
class BasinHoppingRunner {
  public:
	BasinHoppingRunner(vector<double> &x0, const Minimizer *minimizer, AdaptiveStepSize *step_taking, Metropolis *accept_test)
		: minimizer(minimizer), step_taking(step_taking), accept_test(accept_test), res() {
		auto minres = (*minimizer)(x0);
		if(!minres.success) cout << "Minimize failed" << endl;

		x = minres.x;
		energy = minres.fun;
		incumbent_minres = minres;
		storage = make_unique<Storage>(minres);
	}

	OptimizeResult res;
	unique_ptr<Storage> storage;

	/** Do one cycle of the basin-hopping algorithm. */
	bool one_cycle() {
		nstep++;
		bool new_global_min = false;
		bool accept = true;
		auto minres = monte_carlo_step(accept);
		if(accept) {
			energy = minres.fun;
			x = minres.x;
			incumbent_minres = minres;
			new_global_min = storage->update(minres);
		}
		return new_global_min;
	}

  private:
	int nstep{0};
	double energy;
	OptimizeResult incumbent_minres;
	vector<double> x;
	const Minimizer *minimizer;
	AdaptiveStepSize *step_taking;
	Metropolis *accept_test;

	/**
	 * Do one Monte Carlo iteration.
	 *
	 * Randomly displace the coordinates, minimize, and decide whether or not to accept the new coordinates.
	 */
	OptimizeResult monte_carlo_step(bool &accept) {
		// Take a random step.
		// Make a copy of x because the step_taking algorithm might change x in place.
		auto x_after_step = step_taking->take_step(x);

		// do a local minimization
		auto minres = (*minimizer)(x_after_step);
		auto x_after_quench = minres.x;
		auto entergy_after_quench = minres.fun;
		if(!minres.success) cout << "Minimize failed" << endl;

		auto test_result = accept_test->accept_reject(minres, incumbent_minres);
		if(!test_result) accept = false;
		step_taking->report(accept);

		return minres;
	}
};

OptimizeResult basin_hopping(vector<double> x0, const Minimizer &minimizer, const Hierarchy *hierarchy, const int trials, const BasinHoppingParams &params, const double best_s, bool &interrupted) {
	// set up
	auto branches = BranchSwapper(hierarchy, params.branch_max);
	auto displacer = RandomDisplacement(params.stepsize);
	auto perturbation = Perturbation(&displacer, &branches, params.mixed);
	auto take_step = AdaptiveStepSize(&displacer, &perturbation, params.step);
	auto metropolis = Metropolis(params.T);
	auto bh = BasinHoppingRunner(x0, &minimizer, &take_step, &metropolis);

	// start main iteration loop
	int count = 0;
	int best = 0;
	for(int i = 0; i < params.niter; i++) {
		auto new_global_min = bh.one_cycle();

		// progress report
		auto &min_result = bh.storage->get_lowest();
		best = int_scale(min(best_s, get_scale(min_result.x)));
#pragma omp critical
		{
			cout << R"({"event": "cont", "data": [)" << trials << ", " << i << ", " << best << ", " << count << "]}" << endl;
		}
		if(check_interrupt()) {
			interrupted = true;
		}

		if(interrupted) break;

		count++;
		if(new_global_min) count = 0;
		else if(count > params.niter_success) break;
	}

#pragma omp critical
	{
		cout << R"({"event": "cont", "data": [)" << trials << ", " << 50 << ", " << best << ", " << count << "]}" << endl;
	}
	return bh.storage->get_lowest();
}
