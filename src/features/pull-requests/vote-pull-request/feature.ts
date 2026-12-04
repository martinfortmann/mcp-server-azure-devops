import { WebApi } from 'azure-devops-node-api';
import { AzureDevOpsError } from '../../../shared/errors';
import {
  PullRequestVote,
  VotePullRequestOptions,
  VotePullRequestResponse,
} from '../types';

/**
 * Azure DevOps reviewer vote values
 */
const voteValues: Record<PullRequestVote, number> = {
  approved: 10,
  approvedWithSuggestions: 5,
  noVote: 0,
  waitingForAuthor: -5,
  rejected: -10,
};

function transformVote(value?: number): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const entry = Object.entries(voteValues).find(([, v]) => v === value);
  return entry ? entry[0] : 'unknown';
}

/**
 * Cast a vote on a pull request as the authenticated user
 *
 * @param connection The Azure DevOps WebApi connection
 * @param projectId The ID or name of the project
 * @param repositoryId The ID or name of the repository (optional)
 * @param pullRequestId The ID of the pull request
 * @param options Options containing the vote
 * @returns The reviewer record with the updated vote
 */
export async function votePullRequest(
  connection: WebApi,
  projectId: string | undefined,
  repositoryId: string | undefined,
  pullRequestId: number,
  options: VotePullRequestOptions,
): Promise<VotePullRequestResponse> {
  try {
    const vote = voteValues[options.vote];
    if (vote === undefined) {
      throw new Error(`Invalid vote value: ${options.vote}`);
    }

    const gitApi = await connection.getGitApi();
    const project = projectId || undefined;

    let resolvedRepositoryId = repositoryId || options.repositoryId;
    if (!resolvedRepositoryId) {
      const pr = await gitApi.getPullRequestById(pullRequestId, project);
      resolvedRepositoryId = pr?.repository?.id;
    }

    if (!resolvedRepositoryId) {
      throw new Error(
        'repositoryId is required (or must be derivable from pullRequestId)',
      );
    }

    // Votes can only be cast by the reviewer themselves, so resolve the caller's identity
    const connectionData = await connection.connect();
    const reviewerId = connectionData?.authenticatedUser?.id;
    if (!reviewerId) {
      throw new Error('Unable to determine the authenticated user');
    }

    const reviewer = await gitApi.createPullRequestReviewer(
      { vote },
      resolvedRepositoryId,
      pullRequestId,
      reviewerId,
      project,
    );

    if (!reviewer) {
      throw new Error('Failed to vote on pull request');
    }

    return {
      reviewer: {
        ...reviewer,
        vote: transformVote(reviewer.vote),
      },
    };
  } catch (error) {
    if (error instanceof AzureDevOpsError) {
      throw error;
    }
    throw new Error(
      `Failed to vote on pull request: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
