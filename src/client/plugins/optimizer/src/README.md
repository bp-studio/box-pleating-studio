# Optimizer

The BP Studio Optimizer is written in C++ and running in the web page by compiling to WebAssembly through [Emscripten](https://emscripten.org/).
Originally, it was written in Python using [SciPy](https://scipy.org/) and ran through [Pyodide](https://pyodide.org/),
but it turns out that re-writing everything in C++ dramatically improve everything:

1. Performance improved by up to 10x.
2. Total package size went from 69MB to less than 1MB.
3. Memory usage went down by 10x.
4. Browser compatibility is a lot better, especially for Safari.

The idea of using the SciPy as optimizer was originally suggested by
[Brandon Wong](https://web.mit.edu/wongb/www/origami/), and it turned out to be pretty successful.
After migrating to C++, we used [NLopt](https://github.com/stevengj/nlopt) as the core optimizer instead,
and later replaced it with a penalty method of our own (see below), which is much faster.
However, dealing with box pleating requires discrete optimization and a few more ingredients.
I shall give a brief explanation of how the algorithm works here.

## Basic idea

The optimization algorithm consists of three major stages:

1. Pre-solving: forget about the grid for the moment,
   pretend that the problem is continuous,
   and try to find a good solution for it.
2. Fitting: try to find a layout constrained to the grid that
   resembles the continuous solution found in the pre-solving stage.
3. Tidying: keep the sheet size found in the fitting stage,
   but rearrange the flaps to make the layout as neat as possible.

The pre-solving stage involves solving a series of optimization problems with nonlinear constraints,
which are instances of the classical circle-river packing problem
studied by Robert J. Lang and implemented in his [TreeMaker](https://langorigami.com/article/treemaker/) app.
Essentially, the problem is about minimizing the sheet size while constraining the Euclidean
distances between each pair of flaps to be at least the corresponding structural distances.
The method starts with a given initial layout (discussed in the next section) and improves the layout progressively,
until it finds a solution that has no better alternatives nearby (i.e. local optima),
as described in the section of local solving.
The other two stages, on the other hand, work entirely on the integer grid
and are solved by combinatorial search instead.

## Pre-solving

There are two modes for choosing the initial layout for solving in the pre-solving stage.
One can either use the current layout in the workspace,
or let the Optimizer to generate random layouts and use the most promising one.

When we use the current layout as reference,
a single round of local solving will typically result in a layout that has essentially the same arrangement,
only packed as tightly as possible.
To explore more possible arrangements, there is an option of "trying variations",
and what it does is to use the [Basin-hopping algorithm](https://en.wikipedia.org/wiki/Basin-hopping)
to find potentially better solutions.
Simply put, it tries to perturb the arrangement a little and solve again from the perturbed layout,
repeating the process several times and keeping the improvements.
This will take longer than a single round of local solving,
but has a pretty good chance of finding a better arrangement if there is one.

Random layout mode, on the other hand,
will generate random arrangements of flaps as the initial layouts for solving,
allowing us to explore unexpected possibilities.
Completely random layouts, however,
tend to be terrible choices as relevant flaps are almost never grouped together.
To overcome this, the Optimizer generates the layouts with the tree structure in mind.
Basically, it will first simplify the tree by representing large branches with single flaps of comparable areas,
generate random layouts with the simplified tree,
and then refine the layout by placing the flaps in a simplified branch randomly into the corresponding region.
More complicated tree could be simplified multiple times,
ensuring the generated layout makes basic sense.
Also, Basin-hopping is automatically enabled in this mode.

### Perturbations of Basin-hopping

Our implementation of Basin-hopping was originally ported from SciPy,
where each step "jiggles" all the coordinates by a small random amount.
That turns out to be nearly useless here:
the local solver almost always brings the jiggled layout back to the same local optimum.
Swapping two flaps works much better, as it jumps to a different arrangement,
but swapping two arbitrary flaps mostly produces nonsense,
as it breaks the grouping of the flaps according to the tree structure.

So the main perturbation is swapping *branches* of the tree:
pick a node with at least two branches containing flaps,
pick two of those branches,
and swap the two groups of flaps (translating each group to the centroid of the other),
keeping the arrangements within the branches.

- In the random layout mode, branches of any size are swapped,
  and a slightly worse sheet (by less than about a grid unit) is occasionally accepted
  to escape from local optima.
  This makes the sheets about 14% smaller than with jiggling,
  at the cost of about 40% more time.
- When trying variations of the current layout,
  only the branches with at most 8 flaps are swapped (alternating randomly with jiggling),
  and only improvements are accepted,
  so that the result remains similar to the original arrangement
  except for some local changes.

### Local solving

The first generation of the local solver was the sequential least squares programming
(SLSQP, a type of [SQP](https://en.wikipedia.org/wiki/Sequential_quadratic_programming) method)
implemented in NLopt, which treated the problem as it is:
maximizing the scale subject to one nonlinear constraint for every pair of flaps.
The trouble is that each iteration of SLSQP solves a least squares subproblem with all the constraints at once,
which takes about O(n⁴) time for n flaps with dense linear algebra.
With a hundred flaps (about 5,000 constraints), a single round could take minutes,
and it often stopped at the iteration limit before converging.

The current solver takes the approach used by most of the recent algorithms for circle packing instead.
For a fixed scale, it turns all the constraints into a penalty *energy*:
the sum of the squared overlaps of the pairs of flaps (and of the violations of the sheet boundary).
Think of the flaps as elastic disks pushing each other away;
the layout is feasible for the scale if and only if the disks can be relaxed to zero energy,
which is an unconstrained minimization solved by [L-BFGS](https://en.wikipedia.org/wiki/Limited-memory_BFGS)
(a quasi-Newton method that only keeps the last few steps in memory).
On success, the scale is increased (i.e. the sheet is shrunk) and the layout is relaxed again;
on failure, the increment is halved, until it is below 0.1%.

This has a few advantages:

1. Each iteration costs only one evaluation of the energy and a few vector operations,
   instead of solving a dense subproblem.
2. Only the pairs that are close to each other contribute to the energy,
   so we keep a [Verlet neighbor list](https://en.wikipedia.org/wiki/Verlet_list):
   the pairs within a few grid units of overlapping, rebuilt only when the flaps have moved far enough.
   As the distance between two flaps changes no faster than the flaps themselves,
   this gives exactly the same results as considering all the pairs.
3. Most of the time is spent on proving that a scale is not attainable,
   so we give up as soon as the energy stops decreasing noticeably.
4. It is robust against bad initial layouts, where SLSQP would sometimes collapse into a terrible solution.

In our benchmarks with random trees (with basin-hopping),
it was about 20x faster than SLSQP for 20 flaps and over 300x faster for 100 flaps,
while the resulting sheets were typically a few percent smaller.
On a collection of real designs (a single round from the existing layouts),
the sheets became smaller for 18 out of 43 designs and larger for only one (by a single grid unit),
and the design with 176 flaps took 0.1 second instead of two minutes.

## Fitting

The first generation of the fitting algorithm was essentially what is known as
[NLP diving](https://www.scipopt.org/doc/html/heur__nlpdiving_8h.html) in the
MINLP literature: it fixed the flaps one by one to nearby grid points (in the
order of their distances to the origin), re-ran the local solver after each fixing to let
the remaining flaps adjust, and never backtracked.
It always produced valid layouts, but it was slow (one local solve per flap per
candidate) and could end up with sheets noticeably larger than necessary.

The current algorithm takes a completely different view of the problem.
Once we fix the sheet size, there is nothing continuous left to optimize:
each flap simply needs an integer grid location,
and the only requirement is that every pair of flaps keeps their required distance.
That is a classical [constraint satisfaction problem](https://en.wikipedia.org/wiki/Constraint_satisfaction_problem) (CSP),
and since the fitting is supposed to resemble the continuous solution anyway,
we only need to consider a small window of grid points around the continuous
location of each flap. So the algorithm goes like this:

1. Start with the sheet size one step below the ceiling of the continuous solution
   (it is occasionally possible to beat the continuous solution on grids), and
   scale the continuous solution to that size.
2. For each flap, list the grid points within a small window around its scaled
   location as its candidates. The window starts as just the floor/ceil
   combinations (at most 4 points), and is enlarged up to 8×8 points if the
   smaller ones fail.
3. Drop all the distance constraints that cannot possibly be violated within the
   windows, which leaves us with only the pairs of flaps that are close to each
   other in the continuous solution.
4. Solve the CSP: first by [arc consistency](https://en.wikipedia.org/wiki/Local_consistency#Arc_consistency)
   (repeatedly removing candidates that are incompatible with every candidate of
   some neighbor, which very often already proves that there is no solution),
   and then by backtracking search that always picks the flap with the fewest
   remaining candidates and tries its candidates in the order of closeness.
   The search has a node limit so that a hopeless attempt is abandoned quickly.
5. If a solution is found, it is verified once more against all constraints using
   exact integer arithmetic, and we are done. Otherwise, enlarge the window; if
   all windows fail, enlarge the sheet by one step and start over.

Since the sheet sizes are tried in increasing order,
the first solution found is the smallest one within the search windows,
and in practice the whole process takes only a few milliseconds even for designs
with a hundred flaps, typically resulting in sheets equal to or smaller than
those produced by NLP diving.

## Tidying

The layout produced by the fitting stage is valid, but it tends to be messy:
flaps end up diagonally next to each other in all sorts of ways,
each such pair forms a *junction* (the overlapping of the two flaps' regions,
see the Core) that has to be resolved by gadgets in the crease pattern,
and the rivers zigzag around them instead of running straight.
So the tidying stage rearranges the flaps to make the layout as neat as possible,
keeping the sheet size and the validity of the layout.

Neatness is measured by two numbers, compared lexicographically:

1. The total number of vertices of the *rough contours* of the flaps and rivers
   (the regions in the layout view, before the gadgets are inserted).
   The fewer vertices there are, the straighter the rivers are and the simpler
   the crease pattern is. The rough contour of a node is the union of the
   rectangles of the flaps below it, each expanded by its distance to the node,
   and its vertices are counted on a compressed grid in `branching/contour.cpp`.
2. The total area of the *uncovered* junctions.
   A junction that is *covered* by another one (in the sense of `stretchTask` in
   the Core) doesn't show up in the crease pattern at all, so only the rest
   counts, and for that the covering rules of the Core are replicated in
   `branching/covering.cpp` (which requires the structure of the tree to be
   passed along with the problem).
   Note that the area of a junction decreases as the two flaps slide from the
   diagonal position towards the axis-aligned position (where the junction
   vanishes), so minimizing it also pushes the flaps into neat rows and columns.

Neither number is a sum over pairs of flaps
(the contours are unions, and whether a junction is covered depends on the other junctions),
which matters for the search algorithm described next.

A tight layout typically has a good portion of flaps that cannot move at all on their own
(every unit move of them is blocked by some neighbor),
so moving one flap at a time gets stuck almost immediately.
Instead, we use [Large Neighborhood Search](https://en.wikipedia.org/wiki/Large_neighbourhood_search):

1. List the *seeds*, which are pairs of flaps worth working on:
   first the uncovered junctions (largest first),
   and then the misaligned adjacent pairs (most misaligned first),
   i.e. pairs of flaps that are next to each other along one axis but whose edges are not aligned along the other.
2. For each seed, form a small group of flaps (the two flaps of the seed,
   plus up to four of the flaps interacting with them, preferring the ones forming larger junctions with them
   and then the ones with less slack, as those are the ones blocking the moves) and fix all the other flaps.
3. Find the best arrangement of the group *exactly*, using the same machinery as
   in the fitting stage (candidate windows, arc consistency and backtracking
   search), but now with a *proxy* objective that is a sum over pairs of flaps
   (so that [branch-and-bound](https://en.wikipedia.org/wiki/Branch_and_bound)
   pruning works). The primary term is the pairwise version of the contour
   vertices: the rectangles of the two flaps are expanded to their lowest common
   ancestor in the tree, and we count the vertical and horizontal lines occupied
   by the vertices of their union (so that touching or collinear edges are
   rewarded). The secondary term is the junction area weighted by the covering
   state of the current layout (covered junctions weigh nothing, so the search is
   free to sacrifice them for the ones that matter).
   The current arrangement is the incumbent (except for swaps, see below),
   so the result can only be equal or better in terms of the proxy.
4. Accept the new arrangement only if the actual objective improves.
5. Repeat the passes until no group can be improved anymore.
   Then, as the proxy gives no guidance in some cases, try moving each single flap
   directly in terms of the actual objective, and try swapping pairs of flaps
   within each group to escape the local optimum, and repeat. A swap is generally
   infeasible by itself, so it is followed by a repair of the neighborhood:
   the same exact search as in step 3, but with the windows of the two flaps
   centered at their swapped locations, and without the current arrangement as the
   incumbent.

Since the flaps in a group are re-arranged jointly, the ones that are stuck
individually can move together with their neighbors, and over multiple passes they
can travel far from where the fitting stage put them.

One weakness of step 4 is that the proxy optimum may *overshoot*:
it may move some flaps in a way that hurts the actual objective
(typically because the flaps that would follow them are not in the group),
while the rest of the moves alone would be a genuine improvement.
Rejecting the whole arrangement throws away the good part as well.
So there is an option of *partial moves*: when the proxy optimum is rejected,
we try applying each proper subset of its moves (that keeps the layout valid),
and accept the best one if the actual objective improves.
Although the number of subsets is exponential in the group size,
most of them are invalid (moves of nearby flaps tend to depend on each other),
so this costs very little in practice.

As the result depends quite a bit on the path taken by the search,
the whole process is run several times, and the best result is kept:

1. With and without the covering weights in the proxy, from the layout of the fitting stage.
2. With the covering weights and partial moves, from the layout of the fitting stage.
3. With the covering weights and partial moves, from the best result so far.

Partial moves change the path considerably, sometimes for the worse,
so the runs without them are still needed;
on the other hand, running without the covering weights in the latter two runs brings no further improvement in practice.
Overall, this takes about 1.8 times as long as the first two runs alone.
